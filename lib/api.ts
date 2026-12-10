const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
const REQUEST_TIMEOUT_MS = 180_000;

export interface ServerModel {
  id: string;
  label: string;
  description: string;
  available: boolean;
  size?: string;
}

export interface ServerRuntime {
  modelRoot: string;
  executionProviders: string[];
  platform: string;
}

export interface ServerResizeInfo {
  maxDimension: number;
  kernels: string[];
  defaultKernel: string;
}

export interface ServerHealth {
  ok: boolean;
  models: ServerModel[];
  runtime: ServerRuntime;
  resize?: ServerResizeInfo;
}

async function parseError(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const data = JSON.parse(text) as { error?: string };
    return data.error ?? text;
  } catch {
    return text || `Request failed (${response.status})`;
  }
}

export async function fetchServerHealth(): Promise<ServerHealth> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  let response: Response;

  try {
    response = await fetch(`${API_BASE}/api/health`, {
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("The local server did not respond.");
    }
    throw new Error("Cannot reach the local server. Start it with `npm run server`.");
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new Error(await parseError(response));
  }
  return (await response.json()) as ServerHealth;
}

export async function removeBackgroundOnServer(
  file: File,
  model: string
): Promise<File> {
  const form = new FormData();
  form.append("image", file);
  form.append("model", model);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE}/api/remove-background`, {
      method: "POST",
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(await parseError(response));
    }

    const blob = await response.blob();
    const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
    return new File([blob], `${baseName}-bg-blasted.png`, {
      type: "image/png",
      lastModified: Date.now(),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("The server took too long to process this image.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export interface ResizeResult {
  file: File;
  width: number;
  height: number;
}

export async function resizeImageOnServer(
  file: File,
  width: number,
  kernel?: string
): Promise<ResizeResult> {
  const form = new FormData();
  form.append("image", file);
  form.append("width", String(width));
  if (kernel) {
    form.append("kernel", kernel);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  try {
    const response = await fetch(`${API_BASE}/api/resize`, {
      method: "POST",
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(await parseError(response));
    }

    const widthHeader = Number(response.headers.get("X-Image-Width"));
    const heightHeader = Number(response.headers.get("X-Image-Height"));
    const blob = await response.blob();
    const type = response.headers.get("Content-Type") ?? blob.type ?? "image/png";
    const extension = type.includes("jpeg")
      ? "jpg"
      : type.includes("webp")
        ? "webp"
        : "png";
    const actualWidth = Number.isFinite(widthHeader) && widthHeader > 0 ? widthHeader : width;
    const baseName = file.name.replace(/\.[^.]+$/, "") || "image";

    return {
      file: new File([blob], `${baseName}-${actualWidth}w.${extension}`, {
        type,
        lastModified: Date.now(),
      }),
      width: actualWidth,
      height: Number.isFinite(heightHeader) && heightHeader > 0 ? heightHeader : 0,
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("The server took too long to resize this image.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
