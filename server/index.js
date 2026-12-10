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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "..", "dist");
const indexHtml = path.join(distDir, "index.html");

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
  };
});

router.post("/api/remove-background", async (ctx) => {
  const form = formidable({
    maxFiles: 1,
    maxFileSize: 50 * 1024 * 1024,
    filter: (part) => Boolean(part.mimetype?.startsWith("image/")),
  });

  let uploadedPath = null;
  try {
    const [fields, files] = await form.parse(ctx.req);
    const fileField = files.image;
    const uploaded = Array.isArray(fileField) ? fileField[0] : fileField;

    if (!uploaded) {
      ctx.status = 400;
      ctx.body = { error: "Missing image file" };
      return;
    }

    uploadedPath = uploaded.filepath;
    const modelField = fields.model;
    const requestedModel = Array.isArray(modelField) ? modelField[0] : modelField;
    const model = resolveModelId(requestedModel);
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
    if (error.httpCode === 413 || error.code === 1009) {
      ctx.status = 413;
      ctx.body = { error: "Image is too large (max 50 MB)" };
      return;
    }
    ctx.status = error.status ?? 500;
    ctx.body = { error: error.message ?? "Failed to remove the background" };
    console.error(error);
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
  console.log(`Model root: ${runtimeInfo().modelRoot}`);
  console.log(`Execution providers: ${runtimeInfo().executionProviders.join(", ")}`);
});

// Large models can take a while on CPU; keep the request alive.
server.requestTimeout = 180_000;

const shutdown = (signal) => {
  console.log(`\n${signal} received, shutting down...`);
  server.close(() => process.exit(0));
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
