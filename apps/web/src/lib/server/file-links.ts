import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "./env";
import { ApiError } from "./http";

/**
 * Links to a project's files (artifacts: rendered videos, images, pages) that work without the session cookie, so
 * <video>, <img>, sandboxed page previews and downloads can load them. A link names one user and one project, is
 * signed with a key derived from the master key, and expires.
 */
const TTL_SEC = 12 * 60 * 60;

const key = () => createHmac("sha256", env.masterKey).update("relaydock:file-links:v1").digest();
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function fileLinkToken(userId: string, projectId: string, now = Date.now()): { token: string; expiresAt: number } {
  const expiresAt = Math.floor(now / 1000) + TTL_SEC;
  const payload = b64(JSON.stringify({ u: userId, p: projectId, e: expiresAt }));
  const sig = b64(createHmac("sha256", key()).update(payload).digest());
  return { token: `${payload}.${sig}`, expiresAt: expiresAt * 1000 };
}

export function verifyFileLink(token: string, now = Date.now()): { userId: string; projectId: string } {
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined || token.length > 1000) throw new ApiError(404, "Not found");
  const want = createHmac("sha256", key()).update(payload).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new ApiError(404, "Not found");
  let data: { u?: unknown; p?: unknown; e?: unknown };
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw new ApiError(404, "Not found");
  }
  if (typeof data.u !== "string" || typeof data.p !== "string" || typeof data.e !== "number") throw new ApiError(404, "Not found");
  if (data.e * 1000 < now) throw new ApiError(410, "This link has expired. Open the file from the app again.");
  return { userId: data.u, projectId: data.p };
}

const TYPES: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", mkv: "video/x-matroska",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", ico: "image/x-icon",
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8",
  srt: "text/plain; charset=utf-8", vtt: "text/vtt; charset=utf-8", pdf: "application/pdf", zip: "application/zip",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", wasm: "application/wasm",
};

export function contentTypeFor(path: string): string {
  const ext = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  return TYPES[ext] ?? "application/octet-stream";
}

/** "bytes=a-b" / "bytes=a-" / "bytes=-n" (one range only) for a file of {@code size} bytes; null = whole file. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | "invalid" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "invalid";
  let start: number;
  let end: number;
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0) return "invalid";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || end < start) return "invalid";
  return { start, end };
}
