"use client";
import { api, ClientApiError } from "./api";

/** Bytes per request: small enough for phones on mobile data, and under the gateway's body limit once in base64. */
const CHUNK = 4 * 1024 * 1024;

/** A file name the server accepts: no slashes or control characters, at most 200 characters. */
export function safeFileName(name: string) {
  // eslint-disable-next-line no-control-regex
  const n = name.replace(/[/\\\x00-\x1f]/g, "_").trim().slice(-200);
  return n && n !== "." && n !== ".." ? n : "file";
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(",") + 1));
    r.onerror = () => reject(r.error ?? new Error("Could not read the file"));
    r.readAsDataURL(blob);
  });
}

/**
 * Send a file to the server for the technician, in order, a chunk at a time (so a large video works on a phone).
 * A chunk that fails on the network is sent again, up to three times. Returns where it landed on the server.
 */
export function uploadToServer(gatewayId: string, file: File, onProgress: (sent: number) => void, signal?: AbortSignal) {
  return uploadChunks("/api/technician/upload", { gatewayId, uploadId: crypto.randomUUID() }, file, onProgress, signal);
}

/** Send a file into a project's workspace (/workspace/uploads/<name>), the same way. */
export function uploadToProject(projectId: string, file: File, onProgress: (sent: number) => void, signal?: AbortSignal) {
  return uploadChunks(`/api/projects/${projectId}/files/upload`, {}, file, onProgress, signal);
}

async function uploadChunks(endpoint: string, extra: Record<string, string>, file: File, onProgress: (sent: number) => void, signal?: AbortSignal) {
  const name = safeFileName(file.name);
  let result = { path: "", size: 0 };
  for (let offset = 0; offset < file.size || offset === 0; offset += CHUNK) {
    const data = await base64(file.slice(offset, offset + CHUNK));
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      try {
        result = await api<{ path: string; size: number }>(endpoint, { body: { ...extra, name, offset, data }, signal });
        break;
      } catch (e) {
        const status = e instanceof ClientApiError ? e.status : 0;
        // A retried chunk that did arrive the first time: the server already has it.
        if (status === 409 && attempt > 1 && /does not match size (\d+)/.exec((e as Error).message)?.[1] === String(Math.min(file.size, offset + CHUNK))) break;
        if (attempt >= 3 || (status >= 400 && status < 500) || signal?.aborted) throw e;
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
    onProgress(Math.min(file.size, offset + CHUNK));
    if (file.size === 0) break;
  }
  if (!result.path) throw new Error("The upload did not finish");
  return result;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
