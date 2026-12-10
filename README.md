# Local Image Background Remover

A React + Vite frontend with a local Node/Koa backend for background removal. Images are
processed by ONNX Runtime on your own machine or LAN server; the browser is only the UI and
never downloads model weights or runs WebGPU/WASM inference.

## Features

- 🎯 Background removal with RMBG-1.4, RMBG-2.0, or MODNet
- 📐 Resize queued images on the server to a custom width (bicubic by default, 4K max)
- 📏 Ready and Done badges show each image's dimensions
- 🎨 Custom background color and image selection while editing
- 💾 Download transparent or edited PNGs
- 🔍 Full-screen preview with zoom, drag-to-pan, and a checkerboard for transparency
- 🖥️ All inference runs on the local Node server
- 📦 No model or ONNX Runtime downloads in the browser
- 🌐 One process serves both the built frontend and the API
- 🔒 Images stay on your machine or trusted LAN

## Architecture

```
Browser (React UI)
        │  POST /api/resize  or  POST /api/remove-background
        ▼
Koa server (Node)
        ├── formidable  → temporary upload
        ├── sharp       → resize (bicubic) / normalize / apply alpha
        └── onnxruntime-node
              ├── CoreML (macOS)
              ├── CUDA (Linux GPU, opt-in)
              └── CPU fallback
```

The frontend is built into `dist/`; Koa serves it as static files and exposes the API under
`/api`. RMBG-2.0's browser limitations (shape metadata, WebGPU storage-buffer limits, and the
~4 GB WebAssembly memory budget) do not apply to the native backend.

## How It Works

1. **Add images**: drag and drop, pick files, or paste from the clipboard. Images are queued;
   nothing starts automatically. Each queued card shows `Ready · W × H`.
2. **Resize (optional)**: choose the resize kernel in the header (**Default/Bicubic** or
   **Lanczos3**), click **Resize**, and enter a width. The server resizes the image
   proportionally; the longest side is capped at 4096 px. Resizing is independent from
   background removal.
3. **Model Selection**: choose RMBG-1.4 (fast), RMBG-2.0 (high quality), or MODNet
   (portraits). Only models installed on the server are selectable.
4. **Background Removal**: click **Remove Background** to send all queued images to the local
   server and create transparent PNGs.
5. **Customization**: choose a background color, image, or keep transparency.
6. **Export**: download the processed result.

## Getting Started

Requires Node.js 20+ (tested on Node 24) and Python 3 for the model downloader.

1. Clone the repository:
```bash
git clone https://github.com/mcmc2010/remove-bg.git
cd remove-bg
```

2. Install dependencies:
```bash
npm install
```

3. Download the model files into `models/` (one-time, ~244 MB):
```bash
python3 scripts/download_models.py
```
The script uses only the Python standard library. Existing files are skipped, interrupted
downloads resume from a `.part` file, and `HF_ENDPOINT=https://hf-mirror.com` can be used where
Hugging Face is slow.

To also fetch the optional RMBG-2.0 fp16 model (~490 MB):
```bash
python3 scripts/download_models.py --model briaai/RMBG-2.0
```

4. Build the frontend and start the server:
```bash
npm start
```

5. Open the URL printed by the server:
```
http://localhost:8787
LAN: http://<your-ip>:8787
```

### Development

Run the API and Vite separately:

```bash
npm run server   # Koa on :8787
npm run dev      # Vite on :5173, proxies /api to :8787
```

The production build is still served by Koa after `npm run build`.

## Server Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address; use `127.0.0.1` for this machine only |
| `MODEL_ROOT` | `models` | Directory containing model folders |
| `ORT_EP` | `coreml,cpu` on macOS, `cpu` elsewhere | Comma-separated execution providers |
| `RESIZE_KERNEL` | `cubic` | sharp resize kernel: `nearest`, `linear`, `cubic`, `mitchell`, `lanczos2`, `lanczos3` |

The server prints the platform, CPU/GPU, device, bundled ORT providers, active execution
providers, model root, and resize kernel at startup. Example (Apple M1 Max):

```
Platform: darwin arm64 · Node v24.22.3
CPU: Apple M1 Max (10 cores, 32 GB RAM)
GPU: Apple M1 Max (Metal 3)
Device: CoreML on Apple M1 Max (Metal 3) + CPU fallback
Bundled ORT providers: cpu, webgpu, coreml
Execution providers: CoreML → CPU
Model root: /path/to/remove-bg/models
Resize: kernel=cubic, max=4096px
```

Examples:

```bash
# macOS (CoreML)
npm run server

# Linux CPU
npm run server

# Linux with a CUDA-enabled onnxruntime-node build
ORT_EP=cuda,cpu npm run server

# Use Lanczos3 for resizing instead of bicubic
RESIZE_KERNEL=lanczos3 npm run server

# Put models outside the repository (optional)
MODEL_ROOT=/path/to/rmbg-models npm run server

# This machine only
HOST=127.0.0.1 npm run server
```

The server prints the model root and active execution providers at startup. `GET /api/health`
returns the installed models and runtime information.

## Model Files

- `models/<org>/<model>/...` - model weights (ignored by git)
- The backend code lives in `server/`; model weights are a separate resource directory and can be moved outside the repository with `MODEL_ROOT`
- RMBG-1.4 is ~168 MB fp32; RMBG-2.0 is ~490 MB fp16; MODNet is ~25 MB
- The browser bundle contains no model weights and no ONNX Runtime Web assets

## Privacy and Deployment

- Inference runs on the machine that runs Koa; images are sent only to that server.
- Uploaded files are written to a temporary path by `formidable` and deleted after processing.
- The server has no authentication and is intended for a local machine or trusted LAN.
  Do not expose it to the public internet without a reverse proxy, auth, rate limiting, and
  upload limits.
- RMBG-2.0 is CC BY-NC 4.0 (non-commercial). Running it on a server does not change the terms.

## Technical Stack

- React + Vite + TailwindCSS
- Koa, `@koa/router`, `koa-static`, and `formidable`
- `onnxruntime-node` with CoreML / CUDA / CPU execution providers
- `sharp` for decoding, resizing (bicubic by default), normalization, and alpha compositing
- Transformers.js `AutoProcessor` (server-side) for model-compatible preprocessing

## Roadmap

- [ ] Replace the serial inference queue with a small job queue and progress UI
- [ ] Add optional access control for larger LAN deployments
- [ ] Benchmark CUDA/TensorRT on Linux and document recommended GPUs

## Credits

Based on the [WebGPU background removal demo](https://github.com/huggingface/transformers.js-examples/tree/main/remove-background-webgpu)
by [@xenova](https://github.com/xenova).

## License

MIT License - feel free to use this in your own projects. Model licenses are separate:
RMBG-1.4 and RMBG-2.0 are non-commercial (CC BY-NC 4.0).
