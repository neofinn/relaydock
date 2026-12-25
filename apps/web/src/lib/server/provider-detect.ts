import "server-only";
import { LLM_SERVICES, llmServiceForKey, type LlmService } from "@/lib/catalog";
import { assertSafeOutboundUrl } from "./url-guard";

/**
 * Work out a model provider from just an API key: which service it belongs to, which endpoint and protocol to use,
 * which models the key can call and a good default. ScaleMax is the default for keys no other service claims.
 */

export type ProviderKind = "anthropic" | "openai_compatible";
export interface DetectedModel {
  id: string;
  kind: ProviderKind;
  baseUrl: string | null;
}
export interface DetectedProvider {
  service: string;
  label: string;
  keyOk: boolean;
  keyType: string | null;
  balance: string | null;
  models: DetectedModel[];
  recommended: string | null;
  notes: string[];
}

const SCALEMAX = "https://api.scalemax.pro";

/** Models best reached through the native Anthropic Messages protocol (full tool use, thinking, caching). */
export const isClaudeModel = (id: string) => /^(claude|fable)-/i.test(id);
import { isChatModel } from "../models";
export { isChatModel };

/** Best default: newest Claude Opus, then Sonnet, then Fable, then a GPT, then whatever comes first. */
export function pickModel(ids: string[]): string | null {
  const chat = ids.filter(isChatModel);
  const ver = (id: string) => (id.match(/(\d+)[.-](\d+)/) ?? id.match(/(\d+)/))?.slice(1).map(Number) ?? [0];
  const newest = (re: RegExp) =>
    chat
      .filter((m) => re.test(m))
      .sort((a, b) => {
        const [x, y] = [ver(a), ver(b)];
        return (y[0]! - x[0]!) || ((y[1] ?? 0) - (x[1] ?? 0)) || a.length - b.length;
      })[0];
  return newest(/^claude-opus/) ?? newest(/^claude-sonnet/) ?? newest(/^fable/) ?? newest(/^gpt-/) ?? chat[0] ?? null;
}

async function getJson(url: string, headers: Record<string, string>) {
  await assertSafeOutboundUrl(url);
  try {
    const r = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(10_000) });
    let json: unknown = null;
    try {
      json = await r.json();
    } catch {
      /* not JSON */
    }
    return { status: r.status, ok: r.ok, json };
  } catch {
    return { status: 0, ok: false, json: null };
  }
}

const ids = (j: unknown) =>
  ((j as { data?: Array<{ id?: unknown }> } | null)?.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === "string");

/** "12.50 credit" style summary from a usage/balance response, whatever its exact shape. */
export function balanceFrom(j: unknown): string | null {
  const found: string[] = [];
  const walk = (o: unknown, path: string, depth: number) => {
    if (!o || typeof o !== "object" || depth > 3) return;
    for (const [k, v] of Object.entries(o)) {
      const name = path ? `${path}.${k}` : k;
      if ((typeof v === "number" || (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v))) && /(remain|balance|credit|available|left)/i.test(k)) found.push(`${name}: ${v}`);
      else walk(v, name, depth + 1);
    }
  };
  walk(j, "", 0);
  return found.slice(0, 3).join(" · ") || null;
}

async function scalemax(key: string): Promise<DetectedProvider | null> {
  const bearer = { authorization: `Bearer ${key}` };
  // Credit keys live under /v1, token-pack keys under /token/v1; a key only works at its own origin.
  for (const [prefix, keyType] of [["", "API-credit key"], ["/token", "token-pack key"]] as const) {
    const usage = await getJson(`${SCALEMAX}${prefix}/v1/usage`, bearer);
    if (!usage.ok) continue;
    const models = await getJson(`${SCALEMAX}${prefix}/v1/models`, bearer);
    const list = ids(models.json).filter(isChatModel);
    return {
      service: "ScaleMax",
      label: "ScaleMax",
      keyOk: true,
      keyType,
      balance: balanceFrom(usage.json),
      models: list.map((id) => (isClaudeModel(id) ? { id, kind: "anthropic", baseUrl: `${SCALEMAX}${prefix}` } : { id, kind: "openai_compatible", baseUrl: `${SCALEMAX}${prefix}/v1` })),
      recommended: pickModel(list),
      notes: [`ScaleMax ${keyType}. Claude models use the native Anthropic protocol; others use the OpenAI-compatible one.`],
    };
  }
  return null;
}

async function openaiStyle(service: LlmService, key: string, base = service.baseUrl!): Promise<DetectedProvider | null> {
  const auth = { authorization: `Bearer ${key}` };
  if (service.verifyPath) {
    const v = await getJson(`${base}${service.verifyPath}`, auth);
    if (!v.ok) return null;
  }
  // Some model lists are public, so also send an empty chat request: a bad key gets 401/403, a good one a 400 for
  // the missing fields (no model runs, nothing is billed).
  if (!service.verifyPath) {
    await assertSafeOutboundUrl(`${base}/chat/completions`);
    const c = await fetch(`${base}/chat/completions`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!c || c.status === 401 || c.status === 403) return null;
  }
  let list: string[];
  if (service.models) {
    list = service.models;
  } else {
    const r = await getJson(`${base}/models`, auth);
    if (!r.ok) return null;
    list = ids(r.json).filter(isChatModel);
  }
  const notes = service.unverifiable ? [`${service.name} only checks the key on the first message, so it isn't verified yet.`] : [];
  return { service: service.name, label: service.name, keyOk: true, keyType: null, balance: null, models: list.map((id) => ({ id, kind: "openai_compatible", baseUrl: base })), recommended: pickModel(list), notes };
}

async function anthropic(key: string): Promise<DetectedProvider | null> {
  const r = await getJson("https://api.anthropic.com/v1/models?limit=100", { "x-api-key": key, "anthropic-version": "2023-06-01" });
  if (!r.ok) return null;
  const list = ids(r.json);
  return { service: "Anthropic", label: "Claude", keyOk: true, keyType: null, balance: null, models: list.map((id) => ({ id, kind: "anthropic", baseUrl: null })), recommended: pickModel(list), notes: [] };
}

function tryService(s: LlmService, key: string) {
  if (s.id === "scalemax") return scalemax(key);
  if (s.id === "anthropic") return anthropic(key);
  return openaiStyle(s, key);
}

/**
 * Detect from a key. `service` is the one the user picked (ScaleMax by default); a key whose prefix clearly belongs to
 * another service is sent there instead. A custom `baseUrl` checks any OpenAI-compatible service.
 */
export async function detectProvider(key: string, opts: { service?: string; baseUrl?: string | null } = {}): Promise<DetectedProvider> {
  const picked = LLM_SERVICES.find((s) => s.id === (opts.service ?? "scalemax"));
  const byPrefix = llmServiceForKey(key);
  const tried: LlmService[] = [];
  const attempt = async (s: LlmService | undefined) => {
    if (!s || tried.includes(s)) return null;
    tried.push(s);
    const found = await tryService(s, key);
    if (found && s !== picked) found.notes.unshift(`This is a ${s.name} key, so it was set up for ${s.name}.`);
    return found;
  };
  if (opts.baseUrl) {
    const base = opts.baseUrl.replace(/\/+$/, "");
    const host = new URL(base).hostname.replace(/^api\./, "").split(".")[0] ?? "API";
    const custom: LlmService = { id: "custom", name: host.charAt(0).toUpperCase() + host.slice(1), kind: "openai_compatible", baseUrl: base, keyUrl: "", blurb: "" };
    const found = (await openaiStyle(custom, key)) ?? (base.endsWith("/v1") ? null : await openaiStyle(custom, key, `${base}/v1`));
    if (found) return found;
  } else {
    const found =
      (await attempt(byPrefix)) ??
      (await attempt(picked)) ??
      (await attempt(LLM_SERVICES[0])) ?? // ScaleMax, the default
      (/^sk-[A-Za-z0-9_-]{20,}$/.test(key) ? await attempt(LLM_SERVICES.find((s) => s.id === "openai")) : null);
    if (found) return found;
  }
  const name = picked?.name ?? "ScaleMax";
  return {
    service: name,
    label: name,
    keyOk: false,
    keyType: null,
    balance: null,
    models: [],
    recommended: null,
    notes: [`${name} didn't accept that key${byPrefix && byPrefix !== picked ? ` (nor ${byPrefix.name}, whose keys look like this)` : ""}. Check it was copied in full, or pick another service.`],
  };
}
