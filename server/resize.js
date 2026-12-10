import sharp from "sharp";

export const MAX_DIMENSION = 4096;

const KERNELS = {
  nearest: sharp.kernel.nearest,
  linear: sharp.kernel.linear,
  cubic: sharp.kernel.cubic,
  mitchell: sharp.kernel.mitchell,
  lanczos2: sharp.kernel.lanczos2,
  lanczos3: sharp.kernel.lanczos3,
};

const DEFAULT_KERNEL = process.env.RESIZE_KERNEL ?? "cubic";

export function listResizeKernels() {
  return Object.keys(KERNELS);
}

function resolveKernel(name) {
  return KERNELS[name] ?? KERNELS[DEFAULT_KERNEL] ?? sharp.kernel.cubic;
}

function outputFormat(mimetype) {
  if (mimetype === "image/jpeg") return "jpeg";
  if (mimetype === "image/webp") return "webp";
  return "png";
}

/**
 * Resize to the requested width while preserving the aspect ratio.
 * The height is capped so the longest side never exceeds 4096 px.
 * Default kernel: cubic (bicubic). Override with RESIZE_KERNEL or the `kernel` field.
 */
export async function resizeImage(inputBuffer, { width, kernel, mimetype }) {
  const targetWidth = Math.max(1, Math.min(MAX_DIMENSION, Math.round(width)));

  let pipeline = sharp(inputBuffer)
    .rotate()
    .resize({
      width: targetWidth,
      height: MAX_DIMENSION,
      fit: "inside",
      kernel: resolveKernel(kernel),
      withoutEnlargement: false,
    });

  const format = outputFormat(mimetype);
  if (format === "jpeg") {
    pipeline = pipeline.jpeg({ quality: 92, mozjpeg: true });
  } else if (format === "webp") {
    pipeline = pipeline.webp({ quality: 92 });
  } else {
    pipeline = pipeline.png({ compressionLevel: 9 });
  }

  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  return {
    data,
    width: info.width,
    height: info.height,
    format: info.format,
    contentType:
      info.format === "jpeg"
        ? "image/jpeg"
        : info.format === "webp"
          ? "image/webp"
          : "image/png",
  };
}
