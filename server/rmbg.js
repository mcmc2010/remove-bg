import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AutoProcessor, RawImage, env } from "@huggingface/transformers";
import * as ort from "onnxruntime-node";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const MODEL_ROOT = path.resolve(
  process.env.MODEL_ROOT ?? path.join(__dirname, "..", "models")
);

env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = `${MODEL_ROOT}/`;
env.useBrowserCache = false;

const MODELS = {
  "briaai/RMBG-1.4": {
    label: "RMBG-1.4",
    description: "Fast, general-purpose background removal",
    file: "onnx/model.onnx",
    input: "input",
    output: "output",
  },
  "briaai/RMBG-2.0": {
    label: "RMBG-2.0 (High Quality)",
    description: "Best edges, slower; runs on the local server",
    file: "onnx/model_fp16.onnx",
    input: "pixel_values",
    output: "alphas",
  },
  "Xenova/modnet": {
    label: "MODNet",
    description: "Portrait and people cutouts",
    file: "onnx/model.onnx",
    input: "input",
    output: "output",
  },
};

const DEFAULT_MODEL = "briaai/RMBG-1.4";

export function listModels() {
  return Object.entries(MODELS).map(([id, meta]) => {
    const modelPath = path.join(MODEL_ROOT, id, meta.file);
    return {
      id,
      label: meta.label,
      description: meta.description,
      available: fs.existsSync(modelPath),
      size: meta.file.includes("fp16") ? "fp16" : "fp32",
    };
  });
}

export function resolveModelId(requested) {
  const id = typeof requested === "string" && MODELS[requested] ? requested : DEFAULT_MODEL;
  const meta = MODELS[id];
  const modelPath = path.join(MODEL_ROOT, id, meta.file);
  if (!fs.existsSync(modelPath)) {
    throw new Error(`Model "${id}" is not installed. Expected: ${modelPath}`);
  }
  return { id, ...meta };
}

function executionProviders() {
  const raw = process.env.ORT_EP;
  if (raw) {
    return raw.split(",").map((name) => name.trim()).filter(Boolean);
  }
  if (process.platform === "darwin") {
    return ["coreml", "cpu"];
  }
  return ["cpu"];
}

const runtimeCache = new Map();
const runtimeLoading = new Map();

async function getRuntime(modelId) {
  if (runtimeCache.has(modelId)) {
    return runtimeCache.get(modelId);
  }
  if (runtimeLoading.has(modelId)) {
    return runtimeLoading.get(modelId);
  }

  const meta = MODELS[modelId];
  if (!meta) {
    throw new Error(`Unknown model: ${modelId}`);
  }

  const modelPath = path.join(MODEL_ROOT, modelId, meta.file);
  const promise = (async () => {
    console.log(`[model] loading ${modelId} from ${modelPath}`);
    const startedAt = Date.now();
    const [session, processor] = await Promise.all([
      ort.InferenceSession.create(modelPath, {
        executionProviders: executionProviders(),
        graphOptimizationLevel: "all",
      }),
      AutoProcessor.from_pretrained(modelId),
    ]);
    console.log(
      `[model] ready ${modelId} in ${Date.now() - startedAt} ms ` +
        `(inputs: ${session.inputNames.join(",")}; outputs: ${session.outputNames.join(",")})`
    );
    const runtime = { session, processor, meta };
    runtimeCache.set(modelId, runtime);
    return runtime;
  })().finally(() => {
    runtimeLoading.delete(modelId);
  });

  runtimeLoading.set(modelId, promise);
  return promise;
}

async function runModel(inputBuffer, modelId) {
  const { session, processor, meta } = await getRuntime(modelId);

  // Decode and orient once, then use the same pixels for the model and the output.
  const { data: rgb, info } = await sharp(inputBuffer)
    .rotate()
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const image = new RawImage(
    new Uint8ClampedArray(rgb.buffer, rgb.byteOffset, rgb.byteLength),
    info.width,
    info.height,
    3
  );

  const { pixel_values } = await processor(image);
  const inputTensor = new ort.Tensor(
    "float32",
    pixel_values.data,
    pixel_values.dims
  );

  const output = await session.run({ [meta.input]: inputTensor });
  const mask = output[meta.output];
  if (!mask) {
    throw new Error(`Model "${modelId}" did not return "${meta.output}"`);
  }

  const [, , maskHeight, maskWidth] = mask.dims;
  if (!maskHeight || !maskWidth) {
    throw new Error(`Unexpected mask shape: ${mask.dims.join("x")}`);
  }

  const maskBytes = Buffer.alloc(maskWidth * maskHeight);
  for (let i = 0; i < maskBytes.length; i += 1) {
    const value = mask.data[i];
    maskBytes[i] = value <= 0 ? 0 : value >= 1 ? 255 : Math.round(value * 255);
  }

  // Resize the soft mask back to the oriented source dimensions.
  const { data: rgba, info: outputInfo } = await sharp(inputBuffer)
    .rotate()
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { data: alpha, info: alphaInfo } = await sharp(maskBytes, {
    raw: { width: maskWidth, height: maskHeight, channels: 1 },
  })
    .resize(outputInfo.width, outputInfo.height, {
      fit: "fill",
      kernel: "cubic",
    })
    // Keep the mask single-channel; sharp would otherwise promote raw output
    // to 3-channel sRGB, which breaks the alpha indexing below.
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelCount = outputInfo.width * outputInfo.height;
  if (alphaInfo.channels !== 1 || alpha.length !== pixelCount) {
    throw new Error(
      `Unexpected alpha mask buffer: ${alphaInfo.channels} channel(s), ${alpha.length} bytes`
    );
  }

  const pixels = Buffer.from(rgba);
  for (let i = 0; i < pixelCount; i += 1) {
    pixels[i * 4 + 3] = alpha[i];
  }

  return sharp(pixels, {
    raw: {
      width: outputInfo.width,
      height: outputInfo.height,
      channels: 4,
    },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

// Inference is serialized: one large model at a time keeps memory/GPU usage predictable.
let queue = Promise.resolve();
export function removeBackground(inputBuffer, modelId) {
  const run = queue.then(
    () => runModel(inputBuffer, modelId),
    () => runModel(inputBuffer, modelId)
  );
  queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function runtimeInfo() {
  return {
    modelRoot: MODEL_ROOT,
    executionProviders: executionProviders(),
    platform: process.platform,
  };
}
