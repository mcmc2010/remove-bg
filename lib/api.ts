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

export interface ServerHealth {
  ok: boolean;
  models: ServerModel[];
  runtime: ServerRuntime;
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
