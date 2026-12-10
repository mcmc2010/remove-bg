const MAX_DIMENSION = 4096;

export interface ImageSize {
  width: number;
  height: number;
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

/**
 * Output dimensions for a requested width, clamped so the longest side is <= 4096.
 * The actual resize is performed by the Node backend with sharp.
 */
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
