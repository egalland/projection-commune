import { filmPartSize, mediaPath } from "@/lib/film-format";
import type { Snapshot } from "@/lib/projection";

type Options = { method?: string; body?: Blob | object; signal?: AbortSignal };
class MediaError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function mediaRequest<T>(path: string, token: string, options: Options = {}): Promise<T> {
  const { body, method = "POST", signal } = options;
  const json = body && !(body instanceof Blob);
  const response = await fetch(path, {
    method, signal, cache: "no-store",
    headers: { "X-Projection-Session": token, ...(json ? { "Content-Type": "application/json" } : {}) },
    body: json ? JSON.stringify(body) : body as Blob | undefined,
  });
  if (response.status === 204) return undefined as T;
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = result && typeof result === "object" && "error" in result && typeof result.error === "string"
      ? result.error : "Le transfert vidéo a échoué.";
    throw new MediaError(response.status, message);
  }
  return result as T;
}

async function retryTransfer<T>(path: string, token: string, options: Options): Promise<T> {
  try {
    return await mediaRequest<T>(path, token, options);
  } catch (error) {
    if (options.signal?.aborted || (!(error instanceof TypeError) && !(error instanceof MediaError && error.status >= 500))) throw error;
    return mediaRequest<T>(path, token, options);
  }
}

export async function uploadFilm(
  code: string, token: string, file: File, signal: AbortSignal, onProgress: (sent: number) => void,
): Promise<Snapshot> {
  const { id } = await mediaRequest<{ id: string }>(mediaPath(code), token, {
    body: { name: file.name, size: file.size }, signal,
  });
  const path = mediaPath(code, id);
  const parts: { partNumber: number; etag: string }[] = [];
  try {
    for (let offset = 0; offset < file.size; offset += filmPartSize) {
      const end = Math.min(file.size, offset + filmPartSize);
      parts.push(await retryTransfer(`${path}?part=${parts.length + 1}`, token, {
        method: "PUT", body: file.slice(offset, end), signal,
      }));
      onProgress(end);
    }
    return await retryTransfer(path, token, { body: { action: "finish", parts }, signal });
  } catch (error) {
    void mediaRequest(path, token, { method: "DELETE", signal: AbortSignal.timeout(10_000) }).catch(() => {});
    throw error;
  }
}
