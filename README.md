# Image Background Remover in the browser 

A powerful React + Vite application that removes backgrounds from images directly in your browser. This app leverages machine learning models through Transformers.js to process media locally, ensuring your files never leave your device.

## Features

- 🎯 One-click background removal for images
- 📐 Resize queued images to a custom width (aspect ratio preserved, 4K max)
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

Both implementations use Transformers.js to run the machine learning models directly in the browser, eliminating the need for server-side processing. The model files and the ONNX Runtime WASM are served from this app; remote model downloads are disabled at runtime.

## How It Works

1. **File Selection**: Add images to the processing queue, optionally resizing them to a custom width first
2. **Model Selection**: 
   - By default, uses RMBG-1.4 for maximum compatibility
   - If WebGPU is available, offers option to switch to MODNet
3. **Background Removal**: Click **Remove Background** to run the selected ML model and create alpha masks
4. **Customization**: Choose a custom background color, image or keep transparency
5. **Export**: Download your processed media with either transparent or colored background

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

- [ ] Evaluate [RMBG-2.0](https://huggingface.co/briaai/RMBG-2.0) as an optional high-quality model for desktop WebGPU. See [docs/rmbg-2.0.md](docs/rmbg-2.0.md) for the size, compatibility, and validation plan.

## Technical Stack

- React + Vite for the frontend framework
- Transformers.js for ML model inference
- RMBG-1.4 as the default cross-browser model
- Optional WebGPU acceleration with MODNet
- IndexedDB (via Dexie.js) for local file management
- TailwindCSS for styling

## Credits

Based on the [WebGPU background removal demo](https://github.com/huggingface/transformers.js-examples/tree/main/remove-background-webgpu) by [@xenova](https://github.com/xenova)

## License

MIT License - feel free to use this in your own projects!
