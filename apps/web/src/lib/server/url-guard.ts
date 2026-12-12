import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { env } from "./env";
import { ApiError } from "./http";

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 10 || a === 127 || a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::1" || v6 === "::" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

/**
 * Validate a user-supplied outbound URL (MCP server, OpenAI-compatible base URL, gateway).
 * Blocks private/loopback targets unless RELAYDOCK_ALLOW_PRIVATE_URLS is set, to limit SSRF.
 * Note: this checks at configuration and call time; it is not a full DNS-rebinding defence.
 */
export async function assertSafeOutboundUrl(raw: string, { requireHttps = false } = {}): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError(400, `Invalid URL: ${raw}`);
  }
  if (!["https:", "http:"].includes(url.protocol)) throw new ApiError(400, "URL must be http(s)");
  if (url.username || url.password) throw new ApiError(400, "Put credentials in the key field, not the URL");
  if (env.allowPrivateUrls || env.trustedHosts.includes(url.hostname.toLowerCase())) return url;
  if (requireHttps && url.protocol !== "https:") throw new ApiError(400, "URL must use https://");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (addrs.length === 0) throw new ApiError(400, `Cannot resolve ${host}`);
  if (addrs.some((a) => isPrivateAddress(a.address))) {
    throw new ApiError(400, `${host} resolves to a private address (set RELAYDOCK_ALLOW_PRIVATE_URLS=true to allow)`);
  }
  return url;
}
