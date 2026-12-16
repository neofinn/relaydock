import "server-only";
import { assertSafeOutboundUrl } from "./url-guard";

/**
 * Recognise an API from whatever the user has: a website, a docs page, an API URL and/or a key.
 * Finds the OpenAPI spec (or llms.txt / docs page), the base URL, how the key is sent, whether it is an AI model
 * gateway (OpenAI- or Anthropic-compatible), and checks the key with a harmless GET. Nothing is saved here.
 */

export type AuthType = "bearer" | "header" | "query" | "basic" | "none";

export interface Discovery {
  name: string;
  baseUrl: string;
  authType: AuthType;
  authName: string | null;
  authPrefix: string | null;
  description: string;
  docsUrl: string | null;
  docsKind: "openapi" | "llms" | "page" | null;
  endpoints: number;
  modelProvider: { kind: "anthropic" | "openai_compatible"; baseUrl: string; models: string[] } | null;
  keyCheck: { ok: boolean; status: number | null; request: string } | null;
  notes: string[];
}

interface Known {
  id: string;
  name: string;
  hosts: string[];
  keyPrefixes?: string[];
  baseUrl: string;
  docsUrl?: string;
  description: string;
  model?: { kind: "anthropic" | "openai_compatible"; baseUrl: string };
}

/** Well-known APIs: recognised by host or key prefix even when their docs can't be crawled. */
export const KNOWN: Known[] = [
  { id: "hostinger", name: "Hostinger", hosts: ["hostinger.com", "hpanel.hostinger.com", "developers.hostinger.com"], baseUrl: "https://developers.hostinger.com", docsUrl: "https://developers.hostinger.com/openapi/openapi.json", description: "Hostinger VPS, DNS, domains and billing API" },
  { id: "scalemax", name: "ScaleMax", hosts: ["scalemax.pro"], baseUrl: "https://api.scalemax.pro", docsUrl: "https://docs.scalemax.pro/openapi.json", description: "ScaleMax AI gateway: models, usage and credit", model: { kind: "openai_compatible", baseUrl: "https://api.scalemax.pro/v1" } },
  { id: "xiprox", name: "XiteNodes", hosts: ["ultraedgedetacenter.com", "xitenodes.com"], keyPrefixes: ["xn_"], baseUrl: "https://panel.ultraedgedetacenter.com", docsUrl: "https://panel.ultraedgedetacenter.com/api/v1/openapi", description: "XiteNodes / XiProx VPS panel: servers, power, IPs, billing" },
  { id: "openai", name: "OpenAI", hosts: ["openai.com", "platform.openai.com", "api.openai.com"], keyPrefixes: ["sk-proj-", "sk-svcacct-"], baseUrl: "https://api.openai.com/v1", description: "OpenAI API", model: { kind: "openai_compatible", baseUrl: "https://api.openai.com/v1" } },
  { id: "anthropic", name: "Anthropic", hosts: ["anthropic.com", "api.anthropic.com", "console.anthropic.com", "claude.com"], keyPrefixes: ["sk-ant-"], baseUrl: "https://api.anthropic.com", description: "Anthropic Claude API", model: { kind: "anthropic", baseUrl: "" } },
  { id: "openrouter", name: "OpenRouter", hosts: ["openrouter.ai"], keyPrefixes: ["sk-or-"], baseUrl: "https://openrouter.ai/api/v1", description: "OpenRouter model gateway", model: { kind: "openai_compatible", baseUrl: "https://openrouter.ai/api/v1" } },
  { id: "groq", name: "Groq", hosts: ["groq.com", "console.groq.com", "api.groq.com"], keyPrefixes: ["gsk_"], baseUrl: "https://api.groq.com/openai/v1", description: "Groq inference API", model: { kind: "openai_compatible", baseUrl: "https://api.groq.com/openai/v1" } },
  { id: "xai", name: "xAI", hosts: ["x.ai", "api.x.ai", "console.x.ai"], keyPrefixes: ["xai-"], baseUrl: "https://api.x.ai/v1", description: "xAI Grok API", model: { kind: "openai_compatible", baseUrl: "https://api.x.ai/v1" } },
  { id: "github", name: "GitHub", hosts: ["github.com", "api.github.com"], keyPrefixes: ["ghp_", "github_pat_", "gho_"], baseUrl: "https://api.github.com", description: "GitHub REST API" },
  { id: "stripe", name: "Stripe", hosts: ["stripe.com", "api.stripe.com"], keyPrefixes: ["sk_live_", "sk_test_", "rk_live_", "rk_test_"], baseUrl: "https://api.stripe.com", docsUrl: "https://raw.githubusercontent.com/stripe/openapi/master/openapi/spec3.json", description: "Stripe payments API" },
];

const hostMatches = (host: string, h: string) => host === h || host.endsWith(`.${h}`);

export function knownFor(url: URL | null, key?: string): Known | null {
  if (url) {
    const k = KNOWN.find((k) => k.hosts.some((h) => hostMatches(url.hostname, h)));
    if (k) return k;
  }
  if (key) return KNOWN.find((k) => k.keyPrefixes?.some((p) => key.startsWith(p))) ?? null;
  return null;
}

// ---------------------------------------------------------------- parsing (pure)

interface Spec {
  openapi?: string;
  swagger?: string;
  host?: string;
  basePath?: string;
  schemes?: string[];
  info?: { title?: string; description?: string };
  servers?: Array<{ url?: string }>;
  paths?: Record<string, Record<string, unknown>>;
  components?: { securitySchemes?: Record<string, SecurityScheme> };
  securityDefinitions?: Record<string, SecurityScheme>;
}
interface SecurityScheme {
  type?: string;
  scheme?: string;
  in?: string;
  name?: string;
}

export function parseSpec(text: string): Spec | null {
  const t = text.trim();
  if (!t.startsWith("{")) return null;
  try {
    const j = JSON.parse(t) as Spec;
    return (j.openapi || j.swagger) && j.paths ? j : null;
  } catch {
    return null;
  }
}

/** Base URL, auth and model-gateway shape from an OpenAPI (3.x or Swagger 2) document. */
export function specInfo(spec: Spec, specUrl: string) {
  let baseUrl: string | null = null;
  const server = spec.servers?.find((s) => s.url)?.url;
  if (server) baseUrl = new URL(server.replace(/\{[^}]+\}/g, ""), specUrl).toString().replace(/\/+$/, "");
  else if (spec.host) baseUrl = `${spec.schemes?.[0] ?? "https"}://${spec.host}${spec.basePath ?? ""}`.replace(/\/+$/, "");

  const schemes = Object.values(spec.components?.securitySchemes ?? spec.securityDefinitions ?? {});
  let auth: { authType: AuthType; authName: string | null; authPrefix: string | null } = { authType: "bearer", authName: null, authPrefix: null };
  if (schemes.length === 0) auth = { authType: "bearer", authName: null, authPrefix: null };
  else {
    const bearer = schemes.find((s) => (s.type === "http" && s.scheme?.toLowerCase() === "bearer") || s.type === "oauth2" || s.type === "openIdConnect");
    const header = schemes.find((s) => s.type === "apiKey" && s.in === "header");
    const query = schemes.find((s) => s.type === "apiKey" && s.in === "query");
    const basic = schemes.find((s) => (s.type === "http" && s.scheme?.toLowerCase() === "basic") || s.type === "basic");
    if (bearer) auth = { authType: "bearer", authName: null, authPrefix: null };
    else if (header?.name?.toLowerCase() === "authorization") auth = { authType: "bearer", authName: null, authPrefix: null };
    else if (header) auth = { authType: "header", authName: header.name ?? "X-API-Key", authPrefix: null };
    else if (query) auth = { authType: "query", authName: query.name ?? "api_key", authPrefix: null };
    else if (basic) auth = { authType: "basic", authName: null, authPrefix: null };
  }

  const paths = Object.keys(spec.paths ?? {});
  const has = (re: RegExp) => paths.find((p) => re.test(p));
  const chat = has(/(^|\/)chat\/completions$/);
  const messages = has(/(^|\/)v1\/messages$/);
  let model: { kind: "anthropic" | "openai_compatible"; baseUrl: string } | null = null;
  if (baseUrl && chat) model = { kind: "openai_compatible", baseUrl: (baseUrl + chat.replace(/\/chat\/completions$/, "")).replace(/\/+$/, "") };
  else if (baseUrl && messages) model = { kind: "anthropic", baseUrl: (baseUrl + messages.replace(/\/v1\/messages$/, "")).replace(/\/+$/, "") };

  let endpoints = 0;
  for (const ops of Object.values(spec.paths ?? {})) endpoints += Object.keys(ops ?? {}).filter((m) => ["get", "post", "put", "patch", "delete"].includes(m)).length;

  return {
    baseUrl,
    ...auth,
    title: spec.info?.title?.trim() || null,
    description: (spec.info?.description ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
    model,
    endpoints,
    /** A GET without path parameters, to check a key with (prefers account/usage/models-like endpoints). */
    probe: pickProbe(spec),
  };
}

function pickProbe(spec: Spec): string | null {
  const gets = Object.entries(spec.paths ?? {})
    .filter(([p, ops]) => ops && "get" in ops && !p.includes("{"))
    .map(([p]) => p);
  const prefer = [/\/(me|user|account|whoami)$/, /\/models$/, /\/usage$/, /\/(wallet|balance|billing)$/, /\/(zones|domains|virtual-machines|vms|servers|projects)$/];
  for (const re of prefer) {
    const hit = gets.find((p) => re.test(p));
    if (hit) return hit;
  }
  return gets.sort((a, b) => a.length - b.length)[0] ?? null;
}

/** Spec links in an HTML docs page: Scalar/Redoc/Swagger UI config or plain links. */
export function specLinks(html: string, pageUrl: string): string[] {
  const out = new Set<string>();
  const add = (u: string) => {
    try {
      out.add(new URL(u, pageUrl).toString());
    } catch {
      /* ignore */
    }
  };
  for (const m of html.matchAll(/(?:data-url|spec-url|specUrl|configUrl|"url"|\burl)\s*[=:]\s*["']([^"'<>\s]+)["']/gi)) {
    if (/openapi|swagger|api-docs|\.json|\.ya?ml|\/spec/i.test(m[1]!)) add(m[1]!);
  }
  for (const m of html.matchAll(/href=["']([^"']+)["']/gi)) if (/openapi|swagger|api-docs/i.test(m[1]!) && !/\.(css|js)$/.test(m[1]!)) add(m[1]!);
  for (const m of html.matchAll(/https:\/\/[a-z0-9.-]+\/[^\s"'<>]*(?:openapi|swagger)[^\s"'<>]*/gi)) add(m[0]);
  return [...out].slice(0, 8);
}

/** Base URL and spec link from an llms.txt ("OpenAI-compatible base URL: https://..."). */
export function parseLlms(text: string, url: string) {
  const base =
    text.match(/base url[^:\n]*:\s*(https:\/\/[^\s·,)]+)/i)?.[1] ??
    text.match(/\b(https:\/\/api\.[a-z0-9.-]+(?:\/v\d+)?)\b/i)?.[1] ??
    null;
  const spec = text.match(/https?:\/\/[^\s)]+(?:openapi|swagger)[^\s)]*/i)?.[0] ?? null;
  const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? null;
  const summary = text.match(/^>\s+(.+)$/m)?.[1]?.trim() ?? "";
  return { base: base?.replace(/[.\s]+$/, "") ?? null, spec: spec ? new URL(spec, url).toString() : null, title, summary };
}

// ---------------------------------------------------------------- fetching

async function get(url: string, init: { headers?: Record<string, string>; max?: number; timeout?: number } = {}) {
  try {
    await assertSafeOutboundUrl(url);
  } catch {
    return null;
  }
  try {
    const res = await fetch(url, { headers: { accept: "application/json, text/plain, text/html;q=0.8, */*;q=0.5", ...init.headers }, redirect: "follow", signal: AbortSignal.timeout(init.timeout ?? 8000) });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > (init.max ?? 8_000_000)) return { status: res.status, ok: res.ok, url: res.url || url, type: res.headers.get("content-type") ?? "", text: "" };
    return { status: res.status, ok: res.ok, url: res.url || url, type: res.headers.get("content-type") ?? "", text: buf.toString("utf8") };
  } catch {
    return null;
  }
}

function rootDomain(host: string) {
  const parts = host.split(".");
  return parts.length > 2 ? parts.slice(-2).join(".") : host;
}

function nameFrom(host: string) {
  const label = rootDomain(host).split(".")[0] ?? host;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function authHeaders(authType: AuthType, key: string, authName: string | null, authPrefix: string | null): { headers: Record<string, string>; query?: [string, string] } {
  if (authType === "bearer") return { headers: { authorization: `Bearer ${key}` } };
  if (authType === "basic") return { headers: { authorization: `Basic ${Buffer.from(key).toString("base64")}` } };
  if (authType === "header" && authName) return { headers: { [authName]: `${authPrefix ?? ""}${key}` } };
  if (authType === "query" && authName) return { headers: {}, query: [authName, key] };
  return { headers: {} };
}

export async function discoverApi(input: string, key?: string): Promise<Discovery> {
  const notes: string[] = [];
  let url: URL | null = null;
  const raw = input.trim();
  if (raw) {
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      throw new Error("That doesn't look like a link. Paste the API's website, docs page or base URL.");
    }
  }
  const known = knownFor(url, key);
  if (!url && !known) throw new Error("Paste the API's website, docs page or base URL (the key alone wasn't recognised).");
  if (known) notes.push(`Recognised ${known.name}${url ? "" : " from the key's prefix"}.`);
  const start = url ?? new URL(known!.baseUrl);
  const host = start.hostname;
  const root = rootDomain(host);

  let specUrl: string | null = null;
  let spec: Spec | null = null;
  let llms: ReturnType<typeof parseLlms> | null = null;
  let llmsUrl: string | null = null;
  let pageUrl: string | null = null;

  const trySpec = async (u: string) => {
    if (spec) return;
    const r = await get(u);
    if (!r?.ok) return;
    const s = parseSpec(r.text);
    if (s) {
      spec = s;
      specUrl = r.url;
    }
    return r;
  };

  // 1. A known API's spec, or the link itself (it may be the spec, an llms.txt, or a docs page that points to one).
  if (known?.docsUrl) await trySpec(known.docsUrl);
  if (!spec && url) {
    const r = await trySpec(url.toString());
    if (!spec && r?.ok) {
      if (/\bllms(-full)?\.txt$/.test(url.pathname) || (r.type.includes("text/plain") && /^#\s/m.test(r.text))) {
        llms = parseLlms(r.text, r.url);
        llmsUrl = r.url;
      } else if (r.type.includes("html")) {
        pageUrl = r.url;
        for (const link of specLinks(r.text, r.url)) {
          await trySpec(link);
          if (spec) break;
        }
      }
    }
  }

  // 2. llms.txt on the host, its docs site and the root domain.
  if (!spec && !llms) {
    const hosts = [...new Set([host, `docs.${root}`, root, `developers.${root}`])];
    const found = await Promise.all(hosts.map((h) => get(`https://${h}/llms.txt`, { max: 1_000_000 })));
    const hit = found.find((r) => r?.ok && r.type.includes("text") && !r.type.includes("html") && /^#\s/m.test(r.text));
    if (hit) {
      llms = parseLlms(hit.text, hit.url);
      llmsUrl = hit.url;
      if (llms.spec) await trySpec(llms.spec);
    }
  }

  // 3. Common spec locations on the API, docs and main hosts.
  if (!spec) {
    const hosts = [...new Set([host, `api.${root}`, `docs.${root}`, `developers.${root}`])];
    const paths = ["/openapi.json", "/api/openapi.json", "/v1/openapi.json", "/api/v1/openapi", "/api/v1/openapi.json", "/api/v3/openapi.json", "/v2/swagger.json", "/api/swagger.json", "/swagger.json", "/swagger/v1/swagger.json", "/api-docs", "/v3/api-docs", "/.well-known/openapi.json"];
    for (const h of hosts) {
      const results = await Promise.all(paths.map((p) => get(`https://${h}${p}`, { timeout: 6000 })));
      const r = results.find((x) => x?.ok && parseSpec(x.text));
      if (r) {
        spec = parseSpec(r.text);
        specUrl = r.url;
        break;
      }
    }
  }

  // Put it together.
  let name = known?.name ?? nameFrom(host);
  let description = known?.description ?? "";
  let baseUrl = known?.baseUrl ?? null;
  let authType: AuthType = "bearer";
  let authName: string | null = null;
  let authPrefix: string | null = null;
  let modelProvider: Discovery["modelProvider"] = known?.model ? { ...known.model, models: [] } : null;
  let probe: string | null = null;
  let endpoints = 0;
  let docsUrl: string | null = null;
  let docsKind: Discovery["docsKind"] = null;

  if (spec && specUrl) {
    const info = specInfo(spec, specUrl);
    const title = info.title?.replace(/\s*-?\s*(REST\s*)?API\s*(Reference|Documentation|Docs)?$/i, "").trim();
    if (!known && title && title.split(/\s+/).length <= 2) name = title;
    if (!known && info.description) description = info.description;
    baseUrl = info.baseUrl ?? baseUrl;
    ({ authType, authName, authPrefix } = info);
    if (info.model) modelProvider = { ...info.model, models: [] };
    probe = info.probe;
    endpoints = info.endpoints;
    docsUrl = specUrl;
    docsKind = "openapi";
    notes.push(`Found the OpenAPI spec (${endpoints} endpoints).`);
  } else if (llms && llmsUrl) {
    if (!known && llms.summary) description = llms.summary.slice(0, 300);
    baseUrl = baseUrl ?? llms.base;
    docsUrl = llmsUrl.replace(/llms\.txt$/, "llms-full.txt");
    docsKind = "llms";
    notes.push("Found the docs written for AI agents (llms.txt).");
  } else if (pageUrl) {
    docsUrl = pageUrl;
    docsKind = "page";
    notes.push("No machine-readable spec found; the docs page will be read as text.");
  } else {
    notes.push("No docs found automatically. Paste them in the form, or a link to the docs page.");
  }
  if (!baseUrl) {
    baseUrl = host.startsWith("api.") || /\/(api|v\d+)(\/|$)/.test(start.pathname) ? start.toString().replace(/\/+$/, "") : `https://api.${root}`;
    notes.push(`Guessed the base URL ${baseUrl}; check it.`);
  }
  if (known?.id === "xiprox") probe = probe ?? "/api/v1/account";

  // An AI model gateway? Ask for its model list (OpenAI-style list or Anthropic-style data[]).
  const modelBase = modelProvider?.baseUrl || (modelProvider?.kind === "anthropic" ? "https://api.anthropic.com" : null);
  const modelCandidates = modelBase
    ? [modelProvider!.kind === "anthropic" ? `${modelBase}/v1/models` : `${modelBase}/models`]
    : [`${baseUrl}/v1/models`, `${baseUrl}/models`];
  const tries = modelCandidates.flatMap((u) => [
    ...(key ? [{ u, h: modelProvider?.kind === "anthropic" ? { "x-api-key": key, "anthropic-version": "2023-06-01" } : { authorization: `Bearer ${key}` } }] : []),
    { u, h: {} as Record<string, string> },
  ]);
  for (const { u, h } of tries) {
    const r = await get(u, { headers: h, max: 4_000_000 });
    if (!r?.ok) continue;
    try {
      const j = JSON.parse(r.text) as { data?: Array<{ id?: string }>; object?: string };
      const ids = (j.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === "string");
      if (ids.length) {
        if (!modelProvider) {
          modelProvider = { kind: "openai_compatible", baseUrl: u.replace(/\/models$/, ""), models: [] };
          notes.push("It's an AI model gateway (OpenAI-compatible): you can also use it as a model provider.");
        }
        modelProvider.models = ids;
        break;
      }
    } catch {
      /* not JSON */
    }
  }
  if (modelProvider && !modelProvider.models.length && modelProvider.kind === "openai_compatible") notes.push("It looks like an AI model gateway; add your key to list its models.");

  // Check the key with a harmless GET, trying the likely ways to send it.
  let keyCheck: Discovery["keyCheck"] = null;
  if (key) {
    const target = new URL((baseUrl.replace(/\/+$/, "") + (probe ?? "")) || baseUrl);
    const attempts: Array<{ authType: AuthType; authName: string | null; authPrefix: string | null }> = [{ authType, authName, authPrefix }];
    if (!spec) {
      for (const a of [
        { authType: "bearer" as const, authName: null, authPrefix: null },
        { authType: "header" as const, authName: "X-API-Key", authPrefix: null },
        { authType: "header" as const, authName: "Authorization", authPrefix: "Token " },
      ])
        if (!attempts.some((x) => x.authType === a.authType && x.authName === a.authName)) attempts.push(a);
    }
    for (const a of attempts) {
      const { headers, query } = authHeaders(a.authType, key, a.authName, a.authPrefix);
      const u = new URL(target);
      if (query) u.searchParams.set(query[0], query[1]);
      const r = await get(u.toString(), { headers, max: 2_000_000 });
      const shown = `GET ${target.toString()}`;
      keyCheck = { ok: !!r?.ok, status: r?.status ?? null, request: shown };
      if (r?.ok) {
        ({ authType, authName, authPrefix } = a);
        notes.push(`Your key works (${shown} → ${r.status}).`);
        break;
      }
    }
    if (keyCheck && !keyCheck.ok) notes.push(`The key check got ${keyCheck.status ?? "no answer"} from ${keyCheck.request}. The key may be wrong, or that endpoint needs other permissions.`);
  }

  return { name: name.replace(/[^\w.-]+/g, "").slice(0, 40) || "API", baseUrl, authType, authName, authPrefix, description, docsUrl, docsKind, endpoints, modelProvider, keyCheck, notes };
}

