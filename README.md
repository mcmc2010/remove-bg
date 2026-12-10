# Image Background Remover in the browser 

A powerful React + Vite application that removes backgrounds from images directly in your browser. This app leverages machine learning models through Transformers.js to process media locally, ensuring your files never leave your device.

## Features

- 🎯 Background removal for images with an explicit start button
- 📐 Resize queued images to a custom width (aspect ratio preserved, 4K max)
- 📏 Ready badges show each queued image's dimensions
- 🎨 Custom background color and image selection
- 💾 Download options for both transparent and colored backgrounds
- 🔍 Click any result to open a full-screen preview with zoom and drag-to-pan
- 🏃‍♂️ Local processing - no server uploads needed
- 🔒 Privacy-focused - all processing happens in your browser
- ⚡ Optional WebGPU acceleration for supported browsers
- 🧪 Experimental RMBG-2.0 option (desktop WebGPU; requires local fp16 weights)
- 📦 Self-hosted models and ONNX Runtime - no model downloads at runtime
- 📱 Quantized model on mobile devices

## Technical Implementation

The app implements a cross-browser approach to background removal with optional WebGPU acceleration:

### Default Implementation (All Browsers)
- Uses [RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4), a robust background removal model
- Desktop loads the full-precision model; mobile and iOS load the quantized model
- Processes images efficiently using WebAssembly

### Optional WebGPU Acceleration
- For browsers with WebGPU support, offers [MODNet](https://huggingface.co/Xenova/modnet) as an alternative
- Can be enabled through a dropdown when WebGPU is available
- Leverages GPU acceleration for potentially faster processing

### Experimental: RMBG-2.0
- [RMBG-2.0](https://huggingface.co/briaai/RMBG-2.0) can be selected when its fp16 weights are installed locally and WebGPU supports `shader-f16`
- Higher quality edges, but much larger and heavier; it currently hits browser memory limits on some devices
- See [docs/rmbg-2.0.md](docs/rmbg-2.0.md) for the validation status and known blockers

These implementations use Transformers.js to run the machine learning models directly in the browser, eliminating the need for server-side processing. The model files and the ONNX Runtime WASM are served from this app; remote model downloads are disabled at runtime.

## How It Works

1. **Add images**: drag and drop, pick files, or paste from the clipboard. Images are queued; processing does not start automatically. Each queued card shows `Ready · W × H`.
2. **Resize (optional)**: click **Resize**, enter a width, and the height is calculated proportionally. The longest side is capped at 4096 px. Resizing is independent from background removal.
3. **Model Selection**:
   - By default, uses RMBG-1.4 for maximum compatibility
   - If WebGPU is available, offers MODNet
   - RMBG-2.0 is available as an experimental option when its local fp16 weights are installed
4. **Background Removal**: click **Remove Background** to run the selected model on all queued images and create alpha masks
5. **Customization**: Choose a custom background color, image or keep transparency
6. **Export**: Download your processed media with either transparent or colored background

## Getting Started

1. Clone the repository:
```bash
git clone https://github.com/addyosmani/bg-remove.git
```

2. Install dependencies:
```bash
npm install
```

3. Download the model files (one-time, ~244 MB):
```bash
python3 scripts/download_models.py
```
The script only uses the Python standard library. Files that already exist are skipped, interrupted downloads resume from a `.part` file, and `HF_ENDPOINT=https://hf-mirror.com` can be used in regions where Hugging Face is slow.

To also fetch the optional RMBG-2.0 fp16 model (~490 MB):
```bash
python3 scripts/download_models.py --model briaai/RMBG-2.0
```

4. Start the development server:
```bash
npm run dev
```

### Local assets

- `public/models/` - model weights downloaded by the script above (ignored by git)
- `public/ort/` - ONNX Runtime WASM files, committed so the app works without fetching a runtime at startup. These must match the `onnxruntime-web` version pinned in `package.json`; the app adds the version to the asset URL so stale files are not reused.

## Browser Support

- **Default Experience**: All modern browsers (Chrome, Firefox, Safari, Edge)
- **Optional WebGPU**: Available in browsers with WebGPU support (recent Chrome, Edge, and Safari)

## Roadmap

- [ ] Finish [RMBG-2.0](https://huggingface.co/briaai/RMBG-2.0) as an optional high-quality desktop model. It is wired up as an experimental option, but the official fp16 export needs shape-metadata cleanup and wide Concat/Split graph surgery, and the browser's ~4 GB WASM memory limit is still a blocker. See [docs/rmbg-2.0.md](docs/rmbg-2.0.md).
- [ ] Move background removal to a Web Worker. The current WebGPU-compatible setup runs RMBG-1.4 on the main thread; a worker would keep the UI responsive while preserving model switching.

## Technical Stack

- React + Vite for the frontend framework
- Transformers.js for ML model inference
- ONNX Runtime Web for WASM and WebGPU execution
- Canvas 2D and `createImageBitmap` for high-quality, aspect-preserving resizing
- RMBG-1.4 as the default cross-browser model
- Optional WebGPU acceleration with MODNet
- IndexedDB (via Dexie.js) for local file management
- TailwindCSS for styling

## Credits

Based on the [WebGPU background removal demo](https://github.com/huggingface/transformers.js-examples/tree/main/remove-background-webgpu) by [@xenova](https://github.com/xenova)

## License

MIT License - feel free to use this in your own projects!
