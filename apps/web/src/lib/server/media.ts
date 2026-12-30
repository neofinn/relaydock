import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { getSecret } from "./secrets";
import { assertSafeOutboundUrl } from "./url-guard";
import { isImageModel, isVideoModel } from "../models";

/**
 * Image and video generation through the user's connected model APIs, in the xAI-style routes that xAI and ScaleMax
 * share: POST /images/generations and /images/edits (synchronous), POST /videos/generations then GET /videos/:id until
 * it is done. Results are stored in the media table and shown in the chat from /api/media/:id.
 */

type ProviderRow = typeof schema.providerConfigs.$inferSelect;

export interface MediaSource {
  providerId: string;
  label: string;
  /** The OpenAI/xAI-style base URL, ending in /v1. */
  base: string;
  image: string[];
  video: string[];
}

const MAX_IMAGE = 25 * 1024 * 1024;
const MAX_VIDEO = 200 * 1024 * 1024;
const VIDEO_TIMEOUT_MS = 15 * 60_000;

/** Where a provider's media routes live, or null when it has none (Anthropic's own API). */
export function mediaBase(p: Pick<ProviderRow, "kind" | "baseUrl">): string | null {
  const base = (p.baseUrl ?? "").replace(/\/+$/, "");
  if (p.kind === "openai_compatible") return base || "https://api.openai.com/v1";
  // ScaleMax serves Claude on its Anthropic route (no /v1 in the base) and media on the OpenAI-style /v1 routes.
  if (base && /scalemax/i.test(base)) return `${base}/v1`;
  return null;
}

const cache = new Map<string, { at: number; image: string[]; video: string[] }>();

async function listModels(base: string, key: string): Promise<string[]> {
  await assertSafeOutboundUrl(base);
  const r = await fetch(`${base}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return [];
  const j = (await r.json().catch(() => null)) as { data?: Array<{ id?: unknown }> } | null;
  return (j?.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === "string");
}

/** The user's APIs that offer image or video models (model lists are cached for 10 minutes). */
export async function mediaSources(userId: string): Promise<MediaSource[]> {
  const rows = await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.userId, userId));
  const out: MediaSource[] = [];
  const seen = new Set<string>();
  for (const p of rows) {
    const base = mediaBase(p);
    if (!base || !p.secretId) continue;
    const key = await getSecret(userId, p.secretId).catch(() => "");
    if (!key) continue;
    const dedupe = `${base}|${key}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    let hit = cache.get(p.id);
    if (!hit || Date.now() - hit.at > 10 * 60_000) {
      const ids = await listModels(base, key).catch(() => [] as string[]);
      hit = { at: Date.now(), image: ids.filter(isImageModel), video: ids.filter(isVideoModel) };
      cache.set(p.id, hit);
    }
    if (hit.image.length || hit.video.length) out.push({ providerId: p.id, label: p.label, base, image: hit.image, video: hit.video });
  }
  return out;
}

/** Pick the API that serves `model` (or the first with that kind of model). */
export function pickSource(sources: MediaSource[], kind: "image" | "video", model?: string) {
  if (model) {
    const s = sources.find((x) => x[kind].includes(model));
    if (s) return { source: s, model };
    const all = sources.flatMap((x) => x[kind]);
    throw new Error(`${model} isn't offered by your connected APIs. ${kind === "image" ? "Image" : "Video"} models you can use: ${all.join(", ") || "none"}.`);
  }
  const s = sources.find((x) => x[kind].length);
  if (!s) throw new Error(`None of your connected APIs offers ${kind} models. Connect one in Settings → Models (for example ScaleMax or xAI).`);
  return { source: s, model: s[kind][0]! };
}

async function keyFor(userId: string, providerId: string) {
  const [p] = await db
    .select()
    .from(schema.providerConfigs)
    .where(and(eq(schema.providerConfigs.id, providerId), eq(schema.providerConfigs.userId, userId)));
  if (!p?.secretId) throw new Error("That API's key is missing: check Settings → Models.");
  return getSecret(userId, p.secretId);
}

function apiError(status: number, body: string) {
  let msg = body.slice(0, 500);
  try {
    const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string; detail?: string };
    msg = (typeof j.error === "string" ? j.error : j.error?.message) || j.message || j.detail || msg;
  } catch {
    /* plain text */
  }
  return new Error(`The API answered ${status}: ${msg}`);
}

async function download(url: string, max: number, signal?: AbortSignal, headers?: Record<string, string>) {
  await assertSafeOutboundUrl(url);
  const r = await fetch(url, { headers, signal: signal ?? AbortSignal.timeout(120_000) });
  if (!r.ok) throw apiError(r.status, await r.text().catch(() => ""));
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > max) throw new Error("The result is too large to keep.");
  return { bytes: buf, mimeType: (r.headers.get("content-type") ?? "").split(";")[0]!.trim() };
}

function sniffImage(b: Buffer): string {
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  if (b.subarray(0, 3).toString() === "GIF") return "image/gif";
  return "image/png";
}

export interface SavedMedia {
  id: string;
  kind: "image" | "video";
  mimeType: string;
  size: number;
}

/** Store an image or video for the user (shown in the chat with a [media …] line). */
export async function saveMedia(userId: string, threadId: string | null, kind: "image" | "video", bytes: Buffer, mimeType: string, model: string, prompt: string) {
  return save(userId, threadId, kind, bytes, mimeType, model, prompt);
}

async function save(userId: string, threadId: string | null, kind: "image" | "video", bytes: Buffer, mimeType: string, model: string, prompt: string) {
  const [row] = await db
    .insert(schema.media)
    .values({ userId, threadId, kind, mimeType, size: bytes.length, bytes, model, prompt: prompt.slice(0, 4000) })
    .returning({ id: schema.media.id });
  return { id: row!.id, kind, mimeType, size: bytes.length } satisfies SavedMedia;
}

export interface ImageRequest {
  prompt: string;
  model: string;
  /** Photos to edit or use as references, as data: URLs. */
  images?: string[];
  aspectRatio?: string;
  n?: number;
}

/** Make (or edit) images; returns the stored results. */
export async function generateImages(userId: string, threadId: string | null, source: MediaSource, req: ImageRequest, signal?: AbortSignal) {
  const key = await keyFor(userId, source.providerId);
  const isXai = /(^|\.)x\.ai\b|grok\.com/i.test(source.base);
  const body: Record<string, unknown> = { model: req.model, prompt: req.prompt, n: Math.min(Math.max(req.n ?? 1, 1), 4) };
  if (req.aspectRatio) body[isXai ? "aspect_ratio" : "size"] = req.aspectRatio;
  if (req.images?.length) {
    if (req.images.length === 1) body.image = { url: req.images[0] };
    else body.images = req.images.map((url) => ({ url }));
  }
  const path = req.images?.length ? "/images/edits" : "/images/generations";
  await assertSafeOutboundUrl(source.base);
  const r = await fetch(`${source.base}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(300_000),
  });
  const text = await r.text();
  if (!r.ok) throw apiError(r.status, text);
  const j = JSON.parse(text) as { data?: Array<{ url?: string | null; b64_json?: string | null; mime_type?: string | null }> };
  const saved: SavedMedia[] = [];
  for (const d of j.data ?? []) {
    let bytes: Buffer;
    let mimeType = d.mime_type ?? "";
    if (d.b64_json) bytes = Buffer.from(d.b64_json, "base64");
    else if (d.url?.startsWith("data:")) bytes = Buffer.from(d.url.slice(d.url.indexOf(",") + 1), "base64");
    else if (d.url) ({ bytes, mimeType } = await download(d.url, MAX_IMAGE, signal));
    else continue;
    if (!mimeType.startsWith("image/")) mimeType = sniffImage(bytes);
    saved.push(await save(userId, threadId, "image", bytes, mimeType, req.model, req.prompt));
  }
  if (!saved.length) throw new Error("The API returned no image.");
  return saved;
}

export interface VideoRequest {
  prompt: string;
  model: string;
  /** First frame, as a data: URL. */
  image?: string;
  duration?: number;
  aspectRatio?: string;
  resolution?: string;
}

const DONE = new Set(["done", "completed", "complete", "succeeded", "success"]);
const FAILED = new Set(["failed", "error", "cancelled", "canceled", "expired", "rejected"]);

/** Start a video, wait until it is done (polling), download and store it. Calls onProgress with 0–100 when known. */
export async function generateVideo(
  userId: string,
  threadId: string | null,
  source: MediaSource,
  req: VideoRequest,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (pct: number | null, status: string) => void } = {},
) {
  const key = await keyFor(userId, source.providerId);
  const auth = { authorization: `Bearer ${key}` };
  const body: Record<string, unknown> = { model: req.model, prompt: req.prompt };
  if (req.image) body.image = { url: req.image };
  if (req.duration) body.duration = req.duration;
  if (req.aspectRatio) body.aspect_ratio = req.aspectRatio;
  if (req.resolution) body.resolution = req.resolution;
  await assertSafeOutboundUrl(source.base);
  const r = await fetch(`${source.base}/videos/generations`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(120_000),
  });
  const text = await r.text();
  if (!r.ok) throw apiError(r.status, text);
  const started = JSON.parse(text) as { request_id?: string; id?: string; task_id?: string };
  const id = started.request_id ?? started.id ?? started.task_id;
  if (!id) throw new Error("The API didn't return a video job id.");

  const deadline = Date.now() + VIDEO_TIMEOUT_MS;
  for (;;) {
    if (signal?.aborted) throw new Error("Cancelled");
    if (Date.now() > deadline) throw new Error(`The video is still not ready after 15 minutes (job ${id}). Ask again later to check.`);
    const p = await fetch(`${source.base}/videos/${encodeURIComponent(id)}`, { headers: auth, signal: signal ?? AbortSignal.timeout(60_000) });
    const pt = await p.text();
    if (!p.ok && p.status !== 202) throw apiError(p.status, pt);
    const s = JSON.parse(pt || "{}") as {
      status?: string;
      progress?: number | null;
      error?: { message?: string } | string | null;
      video?: { url?: string | null } | null;
      url?: string | null;
      video_url?: string | null;
    };
    const status = String(s.status ?? "").toLowerCase();
    onProgress?.(typeof s.progress === "number" ? s.progress : null, status || "pending");
    if (FAILED.has(status)) {
      const why = typeof s.error === "string" ? s.error : s.error?.message;
      throw new Error(`The video failed${why ? `: ${why}` : "."}`);
    }
    if (DONE.has(status)) {
      const url = s.video?.url ?? s.url ?? s.video_url;
      const got = url
        ? await download(url, MAX_VIDEO, signal, new URL(url).origin === new URL(source.base).origin ? auth : undefined)
        : await download(`${source.base}/videos/${encodeURIComponent(id)}/content`, MAX_VIDEO, signal, auth);
      return save(userId, threadId, "video", got.bytes, got.mimeType.startsWith("video/") ? got.mimeType : "video/mp4", req.model, req.prompt);
    }
    await new Promise((res) => setTimeout(res, 5000));
  }
}
