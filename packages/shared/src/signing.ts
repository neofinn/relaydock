import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Request signing between the API gateway and the Environment Gateway.
 *
 * signature = hex(HMAC-SHA256(secret, `${ts}\n${nonce}\n${METHOD}\n${path}\n${sha256hex(body)}`))
 * Headers: x-rd-timestamp (unix ms), x-rd-nonce, x-rd-signature.
 */
export const SIGNATURE_HEADERS = {
  timestamp: "x-rd-timestamp",
  nonce: "x-rd-nonce",
  signature: "x-rd-signature",
} as const;

export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function canonicalString(ts: string, nonce: string, method: string, path: string, body: string): string {
  return `${ts}\n${nonce}\n${method.toUpperCase()}\n${path}\n${sha256Hex(body)}`;
}

export function sign(secret: string, ts: string, nonce: string, method: string, path: string, body: string): string {
  return createHmac("sha256", secret).update(canonicalString(ts, nonce, method, path, body)).digest("hex");
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export function verify(
  secret: string,
  headers: { ts?: string | null; nonce?: string | null; signature?: string | null },
  method: string,
  path: string,
  body: string,
  now = Date.now(),
): VerifyResult {
  const { ts, nonce, signature } = headers;
  if (!ts || !nonce || !signature) return { ok: false, reason: "missing signature headers" };
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > MAX_CLOCK_SKEW_MS) return { ok: false, reason: "stale timestamp" };
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) return { ok: false, reason: "bad nonce" };
  const expected = Buffer.from(sign(secret, ts, nonce, method, path, body), "hex");
  let given: Buffer;
  try {
    given = Buffer.from(signature, "hex");
  } catch {
    return { ok: false, reason: "bad signature encoding" };
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "bad signature" };
  return { ok: true };
}
