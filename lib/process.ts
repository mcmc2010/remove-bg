import {
  env,
  AutoModel,
  AutoProcessor,
  RawImage,
  PreTrainedModel,
  Processor
} from "@huggingface/transformers";

// Serve all ML assets locally from the `public/` directory so the app never
// needs to download models or the ONNX runtime from the internet.
// Model files live in `public/models/<org>/<model>/...`.
const ASSET_BASE = import.meta.env.BASE_URL;
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = `${ASSET_BASE}models/`;

// The self-hosted runtime must match the bundled onnxruntime-web build. Include
// its version in the URL so browsers don't reuse a stale wasm/mjs from an older
// build (which fails with `_OrtGetEpDevices is not a function`).
const ORT_VERSION = ((env.backends?.onnx as any)?.versions?.web as string | undefined) ?? "1.31.1";
const ORT_ASSET_QUERY = `?v=${encodeURIComponent(ORT_VERSION)}`;

if (env.backends?.onnx?.wasm) {
  // Use the object form so transformers.js pre-fetches the .mjs factory and
  // loads it from a blob URL. Vite does not allow importing modules from
  // `public/`, which is where the self-hosted runtime files live.
  env.backends.onnx.wasm.wasmPaths = {
    mjs: `${ASSET_BASE}ort/ort-wasm-simd-threaded.asyncify.mjs${ORT_ASSET_QUERY}`,
    wasm: `${ASSET_BASE}ort/ort-wasm-simd-threaded.asyncify.wasm${ORT_ASSET_QUERY}`,
  };
}

// Initialize different model configurations
const WEBGPU_MODEL_ID = "Xenova/modnet";
const HIGH_QUALITY_MODEL_ID = "briaai/RMBG-2.0";
const FALLBACK_MODEL_ID = "briaai/RMBG-1.4";
// RMBG-2.0 is only shipped as an fp16 export, which requires WebGPU with
// `shader-f16` support.
const HIGH_QUALITY_MODEL_FILE = "onnx/model_fp16.onnx";

export type ModelId =
  | typeof FALLBACK_MODEL_ID
  | typeof WEBGPU_MODEL_ID
  | typeof HIGH_QUALITY_MODEL_ID;

interface ModelState {
  model: PreTrainedModel | null;
  processor: Processor | null;
  isWebGPUSupported: boolean;
  isHighQualitySupported: boolean;
  currentModelId: string;
  isIOS: boolean;
}

interface ModelInfo {
  currentModelId: string;
  isWebGPUSupported: boolean;
  isHighQualitySupported: boolean;
  isIOS: boolean;
  hasModel: boolean;
}

// iOS detection
const isIOS = () => {
  return [
    'iPad Simulator',
    'iPhone Simulator',
    'iPod Simulator',
    'iPad',
    'iPhone',
    'iPod'
  ].includes(navigator.platform)
  || (navigator.userAgent.includes("Mac") && "ontouchend" in document);
};

// Mobile device detection, used to choose between the quantized model
// (mobile, smaller/faster) and the full-precision model (desktop).
const isMobileDevice = () => {
  if (isIOS()) {
    return true;
  }
  const uaData = (navigator as any).userAgentData;
  if (uaData && typeof uaData.mobile === "boolean") {
    return uaData.mobile;
  }
  return /Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent);
};

const state: ModelState = {
  model: null,
  processor: null,
  isWebGPUSupported: false,
  isHighQualitySupported: false,
  currentModelId: FALLBACK_MODEL_ID,
  isIOS: isIOS()
};

// ORT cannot switch wasm.proxy after the backend has initialized. WebGPU
// sessions require the main-thread backend, so desktop always runs with
// proxy off. iOS only uses RMBG-1.4, where the worker keeps the UI responsive.
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.proxy = state.isIOS;
}

async function getWebGPUAdapter(): Promise<any | null> {
  const gpu = (navigator as any).gpu;
  if (!gpu) {
    return null;
  }
  try {
    return await gpu.requestAdapter();
  } catch (error) {
    console.error("Failed to request a WebGPU adapter:", error);
    return null;
  }
}

// RMBG-2.0 is optional: it needs the locally installed fp16 weights and a
// WebGPU adapter that supports `shader-f16`. Cache the result for the session.
let highQualitySupport: Promise<boolean> | null = null;
export function detectHighQualitySupport(): Promise<boolean> {
  if (!highQualitySupport) {
    highQualitySupport = (async () => {
      if (state.isIOS) {
        return false;
      }

      const adapter = await getWebGPUAdapter();
      if (!adapter || !adapter.features?.has?.("shader-f16")) {
        return false;
      }

      try {
        const response = await fetch(
          `${ASSET_BASE}models/${HIGH_QUALITY_MODEL_ID}/${HIGH_QUALITY_MODEL_FILE}`,
          { method: "HEAD" }
        );
        state.isHighQualitySupported = response.ok;
      } catch {
        state.isHighQualitySupported = false;
      }
      return state.isHighQualitySupported;
    })();
  }
  return highQualitySupport;
}

// Initialize a model with the WebGPU backend. Returns null when WebGPU (or
// fp16) is unavailable, so callers can fall back to another model.
let lastWebGPUError: string | null = null;
async function loadWebGPUModel(
  modelId: string,
  dtype: "fp16" | "fp32",
  config?: Record<string, unknown>
) {
  const adapter = await getWebGPUAdapter();
  if (!adapter) {
    lastWebGPUError = "WebGPU is not available in this browser.";
    return null;
  }
  if (dtype === "fp16" && !adapter.features?.has?.("shader-f16")) {
    lastWebGPUError = "This GPU does not support fp16 shaders.";
    return null;
  }

  try {
    const model = await AutoModel.from_pretrained(modelId, {
      device: "webgpu",
      dtype,
      ...(config ? { config } : {})
    });
    const processor = await AutoProcessor.from_pretrained(modelId);
    lastWebGPUError = null;
    return { model, processor };
  } catch (error) {
    lastWebGPUError = error instanceof Error ? error.message : String(error);
    console.error(`WebGPU initialization failed for ${modelId}:`, error);
    return null;
  }
}

// Swap in a newly loaded model and release the previous sessions. Releasing
// keeps GPU/WASM memory free when switching between large models.
function applyModel(model: PreTrainedModel, processor: Processor, modelId: string) {
  const previous = state.model;
  state.model = model;
  state.processor = processor;
  state.currentModelId = modelId;

  if (previous && previous !== model) {
    previous.dispose().catch((error) => {
      console.error("Failed to dispose the previous model:", error);
    });
  }
}

// Initialize the model based on the selected model ID
export async function initializeModel(forceModelId?: string): Promise<boolean> {
  const selectedModelId = forceModelId || FALLBACK_MODEL_ID;

  try {
    // Always use RMBG-1.4 for iOS
    if (state.isIOS) {
      console.log('iOS detected, using RMBG-1.4 model');

      const model = await AutoModel.from_pretrained(FALLBACK_MODEL_ID, {
        // Mobile devices use the quantized (smaller) weights.
        dtype: "q8",
        config: { model_type: 'custom' }
      });

      const processor = await AutoProcessor.from_pretrained(FALLBACK_MODEL_ID, {
        config: {
          do_normalize: true,
          do_pad: false,
          do_rescale: true,
          do_resize: true,
          image_mean: [0.5, 0.5, 0.5],
          feature_extractor_type: "ImageFeatureExtractor",
          image_std: [1, 1, 1],
          resample: 2,
          rescale_factor: 0.00392156862745098,
          size: { width: 1024, height: 1024 },
        }
      });

      applyModel(model, processor, FALLBACK_MODEL_ID);
      return true;
    }

    // RMBG-2.0 (BiRefNet) only runs on WebGPU with fp16 support.
    if (selectedModelId === HIGH_QUALITY_MODEL_ID) {
      if (!state.isHighQualitySupported && !(await detectHighQualitySupport())) {
        throw new Error(
          "RMBG-2.0 requires WebGPU with fp16 support and local model files. " +
          "Run `python3 scripts/download_models.py --model briaai/RMBG-2.0` first."
        );
      }

      const loaded = await loadWebGPUModel(HIGH_QUALITY_MODEL_ID, "fp16", {
        model_type: "birefnet"
      });
      if (!loaded) {
        throw new Error(
          "Failed to start RMBG-2.0 on WebGPU" +
          (lastWebGPUError ? `: ${lastWebGPUError}` : ".") +
          " Switch back to RMBG-1.4."
        );
      }

      applyModel(loaded.model, loaded.processor, HIGH_QUALITY_MODEL_ID);
      return true;
    }

    // MODNet runs on WebGPU; if it fails, fall through to RMBG-1.4.
    if (selectedModelId === WEBGPU_MODEL_ID) {
      const loaded = await loadWebGPUModel(WEBGPU_MODEL_ID, "fp32", {
        model_type: 'modnet',
        architectures: ['MODNet']
      });
      if (loaded) {
        applyModel(loaded.model, loaded.processor, WEBGPU_MODEL_ID);
        return true;
      }
    }

    // Use fallback model (models are served locally)
    
    // Use the full-precision model on desktop and the quantized model on mobile
    const mobile = isMobileDevice();
    const dtype = mobile ? "q8" : "fp32";
    console.log(`Using ${dtype} RMBG-1.4 model (${mobile ? "mobile" : "desktop"} device)`);

    const model = await AutoModel.from_pretrained(FALLBACK_MODEL_ID, {
      dtype,
      progress_callback: (progress: { progress?: number }) => {
        if (typeof progress?.progress === "number") {
          console.log(`Loading model: ${Math.round(progress.progress)}%`);
        }
      }
    });
    
    const processor = await AutoProcessor.from_pretrained(FALLBACK_MODEL_ID, {
      revision: "main",
      config: {
        do_normalize: true,
        do_pad: true,
        do_rescale: true,
        do_resize: true,
        image_mean: [0.5, 0.5, 0.5],
        feature_extractor_type: "ImageFeatureExtractor",
        image_std: [0.5, 0.5, 0.5],
        resample: 2,
        rescale_factor: 0.00392156862745098,
        size: { width: 1024, height: 1024 }
      }
    });
    
    if (!model || !processor) {
      throw new Error("Failed to initialize model or processor");
    }
    
    applyModel(model, processor, FALLBACK_MODEL_ID);
    return true;
  } catch (error) {
    console.error("Error initializing model:", error);
    if (forceModelId === WEBGPU_MODEL_ID) {
      console.log("Falling back to cross-browser model...");
      return initializeModel(FALLBACK_MODEL_ID);
    }
    throw new Error(error instanceof Error ? error.message : "Failed to initialize background removal model");
  }
}

// Get current model info
export function getModelInfo(): ModelInfo {
  return {
    currentModelId: state.currentModelId,
    isWebGPUSupported: Boolean((navigator as any).gpu),
    isHighQualitySupported: state.isHighQualitySupported,
    isIOS: state.isIOS,
    hasModel: Boolean(state.model && state.processor)
  };
}

export async function processImage(image: File): Promise<File> {
  if (!state.model || !state.processor) {
    throw new Error("Model not initialized. Call initializeModel() first.");
  }

  const img = await RawImage.fromURL(URL.createObjectURL(image));
  
  try {
    // Pre-process image
    const { pixel_values } = await state.processor(img);

    // RMBG-2.0 (BiRefNet) expects `pixel_values` and returns `alphas`.
    // MODNet and RMBG-1.4 expect `input` and return `output`.
    const outputs =
      state.currentModelId === HIGH_QUALITY_MODEL_ID
        ? await state.model({ pixel_values })
        : await state.model({ input: pixel_values });
    const mask = outputs.alphas ?? outputs.output;

    // Resize mask back to original size
    const maskData = (
      await RawImage.fromTensor(mask[0].mul(255).to("uint8")).resize(
        img.width,
        img.height,
      )
    ).data;

    // Create new canvas
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    if(!ctx) throw new Error("Could not get 2d context");
    
    // Draw original image output to canvas
    ctx.drawImage(img.toCanvas(), 0, 0);

    // Update alpha channel
    const pixelData = ctx.getImageData(0, 0, img.width, img.height);
    for (let i = 0; i < maskData.length; ++i) {
      pixelData.data[4 * i + 3] = maskData[i];
    }
    ctx.putImageData(pixelData, 0, 0);
    
    // Convert canvas to blob
    const blob = await new Promise<Blob>((resolve, reject) => 
      canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error("Failed to create blob")), 
        "image/png"
      )
    );
    
    const [fileName] = image.name.split(".");
    const processedFile = new File([blob], `${fileName}-bg-blasted.png`, { type: "image/png" });
    return processedFile;
  } catch (error) {
    console.error("Error processing image:", error);
    throw new Error("Failed to process image");
  }
}

export async function processImages(images: File[]): Promise<File[]> {
  console.log("Processing images...");
  const processedFiles: File[] = [];
  
  for (const image of images) {
    try {
      const processedFile = await processImage(image);
      processedFiles.push(processedFile);
      console.log("Successfully processed image", image.name);
    } catch (error) {
      console.error("Error processing image", image.name, error);
    }
  }
  
  console.log("Processing images done");
  return processedFiles;
}
