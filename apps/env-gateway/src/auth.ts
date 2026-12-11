import { SIGNATURE_HEADERS, MAX_CLOCK_SKEW_MS, verify, type VerifyResult } from "@relaydock/shared";
import type { IncomingHttpHeaders } from "node:http";

/** Remembers nonces for the clock-skew window to block replayed requests. */
export class NonceCache {
  private seen = new Map<string, number>();
  constructor(private ttlMs = MAX_CLOCK_SKEW_MS * 2) {}

  /** Returns false if the nonce was already used. */
  use(nonce: string, now = Date.now()): boolean {
    if (this.seen.size > 10_000) this.sweep(now);
    const exp = this.seen.get(nonce);
    if (exp !== undefined && exp > now) return false;
    this.seen.set(nonce, now + this.ttlMs);
    return true;
  }

  private sweep(now: number) {
    for (const [k, exp] of this.seen) if (exp <= now) this.seen.delete(k);
  }
}

function header(h: IncomingHttpHeaders, name: string): string | null {
  const v = h[name];
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

export function authenticate(
  secret: string,
  nonces: NonceCache,
  headers: IncomingHttpHeaders,
  method: string,
  pathWithQuery: string,
  body: string,
): VerifyResult {
  const nonce = header(headers, SIGNATURE_HEADERS.nonce);
  const result = verify(
    secret,
    { ts: header(headers, SIGNATURE_HEADERS.timestamp), nonce, signature: header(headers, SIGNATURE_HEADERS.signature) },
    method,
    pathWithQuery,
    body,
  );
  if (!result.ok) return result;
  if (!nonces.use(nonce!)) return { ok: false, reason: "replayed nonce" };
  return result;
}
