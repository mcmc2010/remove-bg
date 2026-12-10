# RMBG-2.0 on the local Node backend

Status: **implemented**. RMBG-2.0 runs in the Node/Koa backend through `onnxruntime-node`;
the browser no longer downloads model weights or runs WebGPU/WASM inference.

## Why it moved to the backend

The browser build hit three blockers with the official `model_fp16.onnx` export:

1. Malformed `value_info` metadata caused `ShapeInferenceError` when creating a WebGPU session.
2. A `Concat` with 1024 inputs and `Split` nodes with 16-32 outputs exceeded the WebGPU
   per-shader storage-buffer limit.
3. BiRefNet at 1024x1024 did not fit inside `onnxruntime-web`'s 32-bit WebAssembly memory
   budget (`std::bad_alloc`).

Native ONNX Runtime avoids all three: it is 64-bit, does not use our WebGPU shader path, and
loads the official model directly. No graph surgery or `value_info` patching is required.

## Validated configuration

- Apple M1 Max, macOS, Node 24
- `onnxruntime-node` 1.30.0 with the CoreML execution provider (`coreml`, `cpu` fallback)
- Official `briaai/RMBG-2.0` `onnx/model_fp16.onnx` (490 MB), unmodified
- Input: a 1730x960 JPEG; output: a PNG with the same dimensions
- Cold model load: about 4.8 s; inference: about 10 s
- RMBG-1.4: about 5 s cold load, about 2 s inference
- MODNet: about 2 s total when the model is already warm

The original model emits non-fatal shape-reuse warnings from CoreML, but the output is correct.

## Backend integration

- Model root: `server/models` (override with `MODEL_ROOT`)
- Model files: `server/models/<org>/<model>/...` (gitignored)
- Inference is serialized so only one large model runs at a time.
- Execution providers:
  - macOS: `coreml,cpu`
  - Linux CPU: `cpu`
  - Linux GPU: set `ORT_EP=cuda,cpu` and use a CUDA-enabled `onnxruntime-node` build
- Endpoint: `POST /api/remove-background` with `image` and `model` multipart fields.
- Health: `GET /api/health` lists installed models and the active providers.

## Remaining considerations

- RMBG-2.0 is licensed CC BY-NC 4.0 (non-commercial); running it on a server does not change
  the license terms.
- CPU-only inference is slow. A GPU/CoreML/CUDA backend is recommended for interactive use.
- The server is intended for a local machine or trusted LAN. Do not expose it to the public
  internet without authentication, rate limiting, and upload limits.
- Images are written to a temporary file by the upload parser and deleted after processing;
  nothing is persisted by the app.
