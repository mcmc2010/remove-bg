import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import Router from "@koa/router";
import Koa from "koa";
import serve from "koa-static";
import formidable from "formidable";

import {
  listModels,
  removeBackground,
  resolveModelId,
  runtimeInfo,
} from "./rmbg.js";
import { MAX_DIMENSION, listResizeKernels, resizeImage } from "./resize.js";
import {
  describeDevice,
  getSystemInfo,
  providerLabel,
} from "./system-info.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "..", "dist");
const indexHtml = path.join(distDir, "index.html");
const systemInfo = getSystemInfo();

const app = new Koa();
const router = new Router();

app.use(async (ctx, next) => {
  const startedAt = Date.now();
  try {
    await next();
  } finally {
    const elapsed = Date.now() - startedAt;
    if (ctx.path.startsWith("/api/")) {
      console.log(`${ctx.method} ${ctx.path} ${ctx.status} ${elapsed}ms`);
    }
  }
});

app.use(async (ctx, next) => {
  try {
    await next();
  } catch (error) {
    const status = error.httpCode ?? error.status ?? 500;
    ctx.status = status;
    ctx.body = { error: error.message ?? "Internal server error" };
    if (status >= 500) {
      console.error(error);
    }
  }
});

router.get("/api/health", (ctx) => {
  ctx.body = {
    ok: true,
    models: listModels(),
    runtime: runtimeInfo(),
    system: systemInfo,
    resize: {
      maxDimension: MAX_DIMENSION,
      kernels: listResizeKernels(),
      defaultKernel: process.env.RESIZE_KERNEL ?? "cubic",
    },
  };
});

function createForm() {
  return formidable({
    maxFiles: 1,
    maxFileSize: 50 * 1024 * 1024,
    filter: (part) => Boolean(part.mimetype?.startsWith("image/")),
  });
}

function firstField(value) {
  return Array.isArray(value) ? value[0] : value;
}

async function readImageUpload(ctx) {
  const [fields, files] = await createForm().parse(ctx.req);
  const fileField = files.image;
  const uploaded = Array.isArray(fileField) ? fileField[0] : fileField;

  if (!uploaded) {
    const error = new Error("Missing image file");
    error.status = 400;
    throw error;
  }

  return { uploaded, fields };
}

function handleUploadError(ctx, error, fallbackMessage) {
  if (error.httpCode === 413 || error.code === 1009) {
    ctx.status = 413;
    ctx.body = { error: "Image is too large (max 50 MB)" };
    return;
  }

  const status = error.httpCode ?? error.status ?? 500;
  ctx.status = status;
  ctx.body = { error: error.message ?? fallbackMessage };
  if (status >= 500) {
    console.error(error);
  }
}

router.post("/api/resize", async (ctx) => {
  let uploadedPath = null;
  try {
    const { uploaded, fields } = await readImageUpload(ctx);
    uploadedPath = uploaded.filepath;

    const width = Number(firstField(fields.width));
    if (!Number.isFinite(width) || width < 1 || width > MAX_DIMENSION) {
      ctx.status = 400;
      ctx.body = { error: `Width must be between 1 and ${MAX_DIMENSION}` };
      return;
    }

    const kernel = firstField(fields.kernel);
    const input = await fs.promises.readFile(uploaded.filepath);
    const result = await resizeImage(input, {
      width,
      kernel,
      mimetype: uploaded.mimetype,
    });

    ctx.type = result.contentType;
    ctx.set("Cache-Control", "no-store");
    ctx.set("X-Image-Width", String(result.width));
    ctx.set("X-Image-Height", String(result.height));
    ctx.body = result.data;

    console.log(
      `[api] resize ${uploaded.originalFilename ?? "image"} -> ` +
        `${result.width}x${result.height} (${kernel ?? "default"})`
    );
  } catch (error) {
    handleUploadError(ctx, error, "Failed to resize the image");
  } finally {
    if (uploadedPath) {
      await fs.promises.unlink(uploadedPath).catch(() => {});
    }
  }
});

router.post("/api/remove-background", async (ctx) => {
  let uploadedPath = null;
  try {
    const { uploaded, fields } = await readImageUpload(ctx);
    uploadedPath = uploaded.filepath;

    const model = resolveModelId(firstField(fields.model));
    const input = await fs.promises.readFile(uploaded.filepath);

    console.log(
      `[api] ${model.id} ${uploaded.originalFilename ?? "image"} ` +
        `${(input.length / 1024 / 1024).toFixed(2)} MB`
    );

    const png = await removeBackground(input, model.id);
    ctx.type = "image/png";
    ctx.set("Cache-Control", "no-store");
    ctx.body = png;
  } catch (error) {
    handleUploadError(ctx, error, "Failed to remove the background");
  } finally {
    if (uploadedPath) {
      await fs.promises.unlink(uploadedPath).catch(() => {});
    }
  }
});

app.use(router.routes());
app.use(router.allowedMethods());

// Serve the built frontend from dist. A missing file falls through to the SPA
// fallback so client-side routes (and the root page) still load.
app.use(serve(distDir, { index: "index.html", defer: false, maxage: 0 }));

app.use(async (ctx, next) => {
  await next();
  if (ctx.status === 404 && ctx.method === "GET" && !ctx.path.startsWith("/api/")) {
    if (!fs.existsSync(indexHtml)) {
      ctx.status = 503;
      ctx.type = "text/plain";
      ctx.body = "Frontend build not found. Run `npm run build` first.";
      return;
    }
    ctx.type = "html";
    ctx.body = fs.createReadStream(indexHtml);
  }
});

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "0.0.0.0";

const server = app.listen(port, host, () => {
  console.log(`RMBG server listening on http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        console.log(`  LAN: http://${address.address}:${port} (${name})`);
      }
    }
  }
  const providers = runtimeInfo().executionProviders;

  console.log(`Platform: ${systemInfo.platform} ${systemInfo.arch} · Node ${systemInfo.node}`);
  console.log(
    `CPU: ${systemInfo.cpuModel} (${systemInfo.cores} cores, ${systemInfo.memoryGB} GB RAM)`
  );
  console.log(`GPU: ${systemInfo.gpus.length ? systemInfo.gpus.join(", ") : "not detected"}`);
  console.log(`Device: ${describeDevice(providers, systemInfo)}`);
  console.log(
    `Bundled ORT providers: ${systemInfo.bundledProviders.join(", ") || "unknown"}`
  );
  console.log(`Execution providers: ${providers.map(providerLabel).join(" → ")}`);
  console.log(`Model root: ${runtimeInfo().modelRoot}`);
  const installedModels = listModels();
  console.log(
    `Models: ${installedModels
      .map((model) => `${model.label}${model.available ? "" : " (missing)"}`)
      .join(", ")}`
  );
  if (!installedModels.some((model) => model.available)) {
    console.warn(
      "No models found. Run `python3 scripts/download_models.py` or set MODEL_ROOT."
    );
  }
  console.log(
    `Resize: kernel=${process.env.RESIZE_KERNEL ?? "cubic"}, max=${MAX_DIMENSION}px`
  );
});

// Large models can take a while on CPU; keep the request alive.
server.requestTimeout = 180_000;

const shutdown = (signal) => {
  console.log(`\n${signal} received, shutting down...`);
  server.close(() => process.exit(0));
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
