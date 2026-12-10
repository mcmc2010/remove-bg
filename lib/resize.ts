const MAX_DIMENSION = 4096;

export interface ImageSize {
  width: number;
  height: number;
}

export interface ResizedImage {
  file: File;
  width: number;
  height: number;
  /** Width the caller asked for, before the 4K longest-side clamp. */
  requestedWidth: number;
  /** True when the output was reduced to keep the longest side <= 4096. */
  clamped: boolean;
}

async function loadBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return await createImageBitmap(file);
  }
}

/** Read an image's natural size without keeping it in memory. */
export async function getImageSize(file: File): Promise<ImageSize> {
  const bitmap = await loadBitmap(file);
  try {
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

/** Output dimensions for a requested width, clamped so the longest side is <= 4096. */
export function getResizeDimensions(
  source: ImageSize,
  requestedWidth: number
): ImageSize & { clamped: boolean } {
  const safeWidth = Math.max(1, Math.round(requestedWidth));
  const ratio = safeWidth / source.width;
  let width = safeWidth;
  let height = Math.max(1, Math.round(source.height * ratio));
  let clamped = false;

  const longest = Math.max(width, height);
  if (longest > MAX_DIMENSION) {
    const scale = MAX_DIMENSION / longest;
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    clamped = true;
  }

  return { width, height, clamped };
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function drawToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number
): HTMLCanvasElement {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not get a 2d context");
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

/**
 * Resize with the browser's high-quality resampler. Large reductions are done
 * in halving steps first, which avoids the aliasing you get from one big jump.
 */
async function resample(
  bitmap: ImageBitmap,
  targetWidth: number,
  targetHeight: number
): Promise<HTMLCanvasElement> {
  let current: CanvasImageSource = bitmap;
  let currentWidth = bitmap.width;
  let currentHeight = bitmap.height;

  while (currentWidth / 2 >= targetWidth && currentHeight / 2 >= targetHeight) {
    const nextWidth = Math.max(targetWidth, Math.round(currentWidth / 2));
    const nextHeight = Math.max(targetHeight, Math.round(currentHeight / 2));
    current = drawToCanvas(current, nextWidth, nextHeight);
    currentWidth = nextWidth;
    currentHeight = nextHeight;
  }

  return drawToCanvas(current, targetWidth, targetHeight);
}

function canvasToBlob(canvas: HTMLCanvasElement, sourceType: string): Promise<Blob> {
  let type = "image/png";
  if (sourceType === "image/jpeg") {
    type = "image/jpeg";
  } else if (sourceType === "image/webp") {
    type = "image/webp";
  }

  const quality = type === "image/png" ? undefined : 0.92;

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Failed to encode the resized image"))),
      type,
      quality
    );
  });
}

function extensionFor(type: string): string {
  if (type === "image/jpeg") return "jpg";
  if (type === "image/webp") return "webp";
  return "png";
}

/**
 * Resize one image to the requested width, preserving the aspect ratio. The
 * longest side is capped at 4096. Returns a new File; the source is untouched.
 */
export async function resizeImageFile(file: File, requestedWidth: number): Promise<ResizedImage> {
  const bitmap = await loadBitmap(file);
  try {
    const { width, height, clamped } = getResizeDimensions(
      { width: bitmap.width, height: bitmap.height },
      requestedWidth
    );

    const canvas = await resample(bitmap, width, height);
    const blob = await canvasToBlob(canvas, file.type);
    const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
    const resizedFile = new File(
      [blob],
      `${baseName}-${width}w.${extensionFor(blob.type)}`,
      { type: blob.type, lastModified: Date.now() }
    );

    return {
      file: resizedFile,
      width,
      height,
      requestedWidth: Math.max(1, Math.round(requestedWidth)),
      clamped,
    };
  } finally {
    bitmap.close();
  }
}
