# RMBG-2.0 evaluation

Status: **deferred** (not implemented). The app continues to use RMBG-1.4 as its default model.

## Summary

RMBG-2.0 is a BiRefNet-based background-removal model and is a clear quality upgrade over
RMBG-1.4, especially around hair, thin structures, transparent objects, and complex edges. It is
technically feasible in this app, but it is a poor default for a browser app because of its size
and compute requirements. This document records the evaluation and the work needed before it can
be offered as an optional model.

## Compatibility notes

- `@huggingface/transformers` 4.3.2 includes a `birefnet` entry in its image-segmentation model
  mapping, so the architecture is recognized.
- `briaai/RMBG-2.0` ships ONNX exports named for the Transformers.js dtype conventions:
  - `model.onnx` - fp32
  - `model_fp16.onnx` - fp16
  - `model_quantized.onnx` / `model_int8.onnx` / `model_uint8.onnx` - 8-bit
  - `model_q4.onnx` - 4-bit
  - `model_q4f16.onnx` - 4-bit weights with fp16 compute
- The official repository is gated (CC BY-NC 4.0); accessing it requires accepting the terms and
  using an HF token. Weights must not be committed because each file is larger than GitHub's
  100 MB limit. `public/models/` is already ignored.

## Cost

Approximate file sizes from the Hugging Face API:

| Variant | Size | Notes |
| --- | ---: | --- |
| fp32 (`model.onnx`) | ~1.0 GB | Highest memory and load time; not recommended for the web |
| fp16 (`model_fp16.onnx`) | ~514 MB | Preferred if quality is the goal; requires `shader-f16` on WebGPU |
| q8 (`model_quantized.onnx`) | ~366 MB | Better suited to WASM than WebGPU; edge quality may drop |
| q4f16 (`model_q4f16.onnx`) | ~234 MB | Smallest; highest risk of visible edge degradation |

For comparison, RMBG-1.4 is ~168 MB fp32 / ~42 MB q8.

## Why it is deferred

1. **Size and hosting**: the smallest useful variant is ~234 MB, and the quality-oriented fp16
   variant is ~514 MB. That is much heavier than RMBG-1.4 and unsuitable for mobile or a default
   download.
2. **Compute**: RMBG-2.0 has ~220M parameters (vs ~42M for RMBG-1.4) and runs at 1024x1024. WASM
   CPU inference is not practical; the feature only makes sense on WebGPU.
3. **Memory**: fp32 needs roughly 2-3 GB of GPU memory including activations; fp16 roughly
   1-1.5 GB. Low-memory desktops and mobile browsers are at risk.
4. **Integration risk**: the app currently assumes an ONNX input named `input` and a single output
   named `output`. RMBG-2.0 may expose multiple scales and uses different preprocessing (ImageNet
   mean/std). Output extraction and the processor config must be verified.
5. **Operator support**: ORT WebGPU must support every op in the exported graph. If an op falls
   back to WASM, latency can become unacceptable.
6. **License**: CC BY-NC 4.0, non-commercial. RMBG-1.4 is also non-commercial, so this is not a
   new restriction for the current project, but commercial use would require a license from BRIA.

## Proposed integration (if revisited)

- Add a third model option, `RMBG-2.0 (High Quality)`, only on desktop when WebGPU is available.
- Keep RMBG-1.4 as the default; never download RMBG-2.0 automatically.
- Prefer `model_fp16.onnx`. Use `q4f16` only if size is a hard constraint, and compare edge quality
  first.
- Require `shader-f16` on the adapter. If unavailable, hide or disable the option and fall back to
  RMBG-1.4. Do not ship fp32 for the web.
- Do not offer it on mobile or iOS.
- Extend `scripts/download_models.py` with an opt-in entry and keep the weights in
  `public/models/` (ignored by git).
- Add a clear one-time download/loading state to the UI.

## Validation checklist

Before writing UI code:

- [ ] Download one variant (`model_fp16.onnx` preferred) plus `config.json` and
      `preprocessor_config.json` into a temporary local model directory.
- [ ] Load it with `AutoModel.from_pretrained` and inspect `session.inputNames` /
      `session.outputNames`; confirm how to obtain the final mask (single output vs multiple
      scales).
- [ ] Confirm the processor settings: 1024x1024 resize, ImageNet mean/std, rescale factor.
- [ ] Create a WebGPU session on Apple Silicon and on a low-end desktop GPU; check for unsupported
      ops or WASM fallback.
- [ ] Measure cold load time, warm inference time, and peak memory for fp16; repeat for q4f16 only
      if size is a concern.
- [ ] Compare masks against RMBG-1.4 fp32 on hair, transparent objects, thin straps, and complex
      backgrounds; check edge quality at 100%.
- [ ] Verify the download flow with the gated official repository and `HF_TOKEN`.

## Decision criteria

Enable the optional mode only if:

- fp16 runs entirely on WebGPU without operator fallback;
- warm inference is acceptable on the target hardware (rough target: under ~5 seconds per image);
- memory stays within a reasonable desktop budget;
- the quality gain over RMBG-1.4 is visible on challenging images;
- the download and license flow is clear to users.

Otherwise, keep RMBG-1.4 and revisit when smaller BiRefNet exports or better WebGPU support are
available.
