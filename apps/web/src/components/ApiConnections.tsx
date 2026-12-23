"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "@/lib/client/api";
import { Badge, Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { Dot, ItemRow, RowList, SectionHead, smallBtn } from "@/components/settings/Row";

interface ApiConn {
  id: string;
  name: string;
  baseUrl: string;
  authType: "bearer" | "header" | "query" | "basic" | "none";
  authName: string | null;
  description: string;
  docsUrl: string | null;
  docsChars: number;
  docsFetchedAt: string | null;
  enabled: boolean;
  autoApproveReads: boolean;
  keyHint: string | null;
}

const select = "min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3";
const textarea = "min-h-28 w-full rounded-xl border border-white/10 bg-white/5 p-3 font-mono text-[12px]";

/** Presets fill the form for well-known APIs; any other API works by filling the fields by hand. */
const PRESETS: Record<string, Partial<Form>> = {
  Hostinger: {
    name: "Hostinger",
    baseUrl: "https://developers.hostinger.com",
    authType: "bearer",
    description: "Hostinger VPS, DNS, domains and billing API",
    docsUrl: "https://developers.hostinger.com/openapi/openapi.json",
  },
  ScaleMax: {
    name: "ScaleMax",
    baseUrl: "https://api.scalemax.pro",
    authType: "bearer",
    description: "ScaleMax AI gateway: model list, usage and remaining credit (GET /v1/usage)",
    docsUrl: "https://docs.scalemax.pro/openapi.json",
  },
  Custom: { name: "", baseUrl: "", authType: "bearer", description: "", docsUrl: "" },
};

interface Form {
  name: string;
  baseUrl: string;
  authType: ApiConn["authType"];
  authName: string;
  authPrefix: string;
  key: string;
  description: string;
  docsUrl: string;
  docs: string;
}
const EMPTY: Form = { name: "", baseUrl: "", authType: "bearer", authName: "", authPrefix: "", key: "", description: "", docsUrl: "", docs: "" };

interface Detected {
  name: string;
  baseUrl: string;
  authType: Form["authType"];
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

/** Paste a link (website, docs or API URL) and a key: RelayDock works out the rest and fills the form. */
function Detect({ onDetected, initial }: { onDetected: (d: Detected, key: string) => void; initial?: { url?: string; key?: string } }) {
  const [url, setUrl] = useState(initial?.url ?? "");
  const [key, setKey] = useState(initial?.key ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [found, setFound] = useState<Detected | null>(null);
  const [model, setModel] = useState("");
  const [provider, setProvider] = useState<string | null>(null);

  // Opened from a chat with a link and a key already found: look at the API straight away.
  const auto = useRef(!!(initial?.url || initial?.key));
  useEffect(() => {
    if (!auto.current) return;
    auto.current = false;
    void detect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function detect(e?: FormEvent) {
    e?.preventDefault();
    setErr(null);
    setFound(null);
    setProvider(null);
    setBusy(true);
    try {
      const d = await api<Detected>("/api/apis/detect", { body: { url, key: key || undefined } });
      setFound(d);
      setModel(d.modelProvider?.models.find((m) => /claude-opus|gpt-5|claude-sonnet/.test(m)) ?? d.modelProvider?.models[0] ?? "");
      onDetected(d, key);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function addProvider() {
    if (!found?.modelProvider) return;
    setProvider("Adding…");
    try {
      const mp = found.modelProvider;
      await api("/api/providers", {
        body: {
          kind: mp.kind,
          label: found.name,
          baseUrl: mp.baseUrl || undefined,
          model,
          apiKey: key || undefined,
        },
      });
      setProvider(`Added ${found.name} as a model provider. Pick it in a chat.`);
    } catch (e) {
      setProvider((e as Error).message);
    }
  }

  return (
    <form onSubmit={detect} className="space-y-3 rounded-xl border border-sky-400/20 bg-sky-400/5 p-3">
      <p className="text-sm font-medium">Smart detect</p>
      <Field label="Link" hint="The API's website, docs page or base URL, e.g. https://dashboard.scalemax.pro/docs">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" autoCapitalize="off" inputMode="url" />
      </Field>
      <Field label="API key (optional)" hint="Used once to check it works and to find how it's sent. Saved encrypted only when you save the API.">
        <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
      </Field>
      <ErrorText>{err}</ErrorText>
      <Button type="submit" variant="subtle" className="w-full" disabled={busy || (!url.trim() && !key.trim())}>
        {busy ? "Looking at the API…" : "Detect"}
      </Button>
      {found && (
        <div className="space-y-2 text-sm">
          <p>
            <b>{found.name}</b> · <span className="font-mono text-xs">{found.baseUrl}</span>
            {found.keyCheck && <Badge tone={found.keyCheck.ok ? "green" : "red"}>{found.keyCheck.ok ? "key works" : `key: ${found.keyCheck.status ?? "no answer"}`}</Badge>}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-xs text-white/60">{found.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          <p className="text-xs text-white/60">The form below is filled in. Check it and press Save API.</p>
          {found.modelProvider && (
            <div className="space-y-2 rounded-lg border border-white/10 p-2">
              <p className="text-xs">
                It is an AI model gateway ({found.modelProvider.kind === "anthropic" ? "Anthropic" : "OpenAI"}-compatible). Use it for chats too:
              </p>
              {found.modelProvider.models.length > 0 ? (
                <select className={select} value={model} onChange={(e) => setModel(e.target.value)}>
                  {found.modelProvider.models.map((m) => <option key={m}>{m}</option>)}
                </select>
              ) : (
                <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Model id" autoCapitalize="off" />
              )}
              <Button type="button" variant="subtle" className="w-full" disabled={!model || !key || provider === "Adding…"} onClick={addProvider}>
                Also add as model provider
              </Button>
              {!key && <p className="text-xs text-white/50">Add your key above to use it as a model provider.</p>}
              {provider && <p className="text-xs">{provider}</p>}
            </div>
          )}
        </div>
      )}
    </form>
  );
}

export function AddApi({ onDone, initial }: { onDone: () => void; initial?: { url?: string; key?: string } }) {
  const [f, setF] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const fill = (d: Detected, key: string) =>
    setF({
      ...EMPTY,
      name: d.name,
      baseUrl: d.baseUrl,
      authType: d.authType,
      authName: d.authName ?? "",
      authPrefix: d.authPrefix ?? "",
      key,
      description: d.description.slice(0, 500),
      docsUrl: d.docsUrl ?? "",
    });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api("/api/apis", {
        body: {
          name: f.name,
          baseUrl: f.baseUrl,
          authType: f.authType,
          authName: f.authName || undefined,
          authPrefix: f.authPrefix || undefined,
          key: f.key || undefined,
          description: f.description || undefined,
          docsUrl: f.docsUrl || undefined,
          docs: f.docs || undefined,
        },
      });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Detect onDetected={fill} initial={initial} />
      <form onSubmit={submit} className="mt-4 space-y-3">
        <Field label="Start from">
          <select className={select} defaultValue="Custom" onChange={(e) => set({ ...EMPTY, ...PRESETS[e.target.value] })}>
            {Object.keys(PRESETS).map((k) => <option key={k}>{k}</option>)}
          </select>
        </Field>
        <Field label="Name" hint="One word the assistant uses to pick this API, e.g. Scalemax">
          <Input required value={f.name} onChange={(e) => set({ name: e.target.value })} autoCapitalize="off" />
        </Field>
        <Field label="Base URL" hint="Every request goes under this URL, e.g. https://api.example.com/v1">
          <Input required type="url" value={f.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} autoCapitalize="off" />
        </Field>
        <Field label="What it is for (optional)">
          <Input value={f.description} onChange={(e) => set({ description: e.target.value })} placeholder="Servers, DNS, billing…" />
        </Field>
        <Field label="How the key is sent">
          <select className={select} value={f.authType} onChange={(e) => set({ authType: e.target.value as Form["authType"] })}>
            <option value="bearer">Authorization: Bearer KEY</option>
            <option value="header">Custom header (e.g. X-API-Key)</option>
            <option value="query">Query parameter (e.g. ?api_key=)</option>
            <option value="basic">Basic auth (user:password)</option>
            <option value="none">No key</option>
          </select>
        </Field>
        {(f.authType === "header" || f.authType === "query") && (
          <div className="grid grid-cols-2 gap-2">
            <Field label={f.authType === "header" ? "Header name" : "Parameter name"}>
              <Input required value={f.authName} onChange={(e) => set({ authName: e.target.value })} placeholder={f.authType === "header" ? "X-API-Key" : "api_key"} autoCapitalize="off" />
            </Field>
            {f.authType === "header" && (
              <Field label="Prefix (optional)">
                <Input value={f.authPrefix} onChange={(e) => set({ authPrefix: e.target.value })} placeholder="Token " autoCapitalize="off" />
              </Field>
            )}
          </div>
        )}
        {f.authType !== "none" && (
          <Field label={f.authType === "basic" ? "user:password" : "API key"} hint="Encrypted on the server; the assistant never sees it.">
            <Input type="password" value={f.key} onChange={(e) => set({ key: e.target.value })} autoComplete="off" />
          </Field>
        )}
        <Field label="Docs URL" hint="OpenAPI/Swagger JSON works best; a Markdown or HTML docs page also works.">
          <Input type="url" value={f.docsUrl} onChange={(e) => set({ docsUrl: e.target.value })} placeholder="https://api.example.com/openapi.json" autoCapitalize="off" />
        </Field>
        <Field label="…or paste the docs">
          <textarea className={textarea} value={f.docs} onChange={(e) => set({ docs: e.target.value })} placeholder="Endpoints, parameters, examples" />
        </Field>
        <ErrorText>{err}</ErrorText>
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Saving and reading docs…" : "Save API"}</Button>
      </form>
    </Card>
  );
}

export function ApiConnections() {
  const [apis, setApis] = useState<ApiConn[]>([]);
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => setApis((await api<{ apis: ApiConn[] }>("/api/apis")).apis), []);
  useEffect(() => void load().catch((e) => setErr((e as Error).message)), [load]);

  const act = (id: string, fn: () => Promise<unknown>, ok?: (r: unknown) => string) => async () => {
    setErr(null);
    try {
      const r = await fn();
      if (ok) setMsg((m) => ({ ...m, [id]: ok(r) }));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <section className="space-y-2">
      <SectionHead title="APIs" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Add"}</Button>} />
      <ErrorText>{err}</ErrorText>
      {adding && <AddApi onDone={() => { setAdding(false); void load(); }} />}
      {apis.length > 0 && (
        <RowList>
          {apis.map((a) => (
            <ItemRow
              key={a.id}
              title={a.name}
              detail={a.description || a.baseUrl.replace(/^https?:\/\//, "")}
              badges={<Dot on={a.enabled} title={a.enabled ? "on" : "off"} />}
            >
              <p className="break-all text-[12px] text-zinc-500">
                {a.baseUrl} · key {a.authType === "none" ? "none" : (a.keyHint ?? "not set")} · docs {a.docsChars ? `${Math.round(a.docsChars / 1000)}k chars` : "none"}
              </p>
              <label className="flex items-center gap-2 text-[13px] text-zinc-300">
                <input type="checkbox" checked={a.autoApproveReads} onChange={act(a.id, () => api(`/api/apis/${a.id}`, { method: "PATCH", body: { autoApproveReads: !a.autoApproveReads } }))} />
                Run GET requests without asking
              </label>
              {msg[a.id] && <p className="whitespace-pre-wrap break-all text-[12px] text-zinc-400">{msg[a.id]}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="subtle" className={smallBtn} onClick={act(a.id, () => api(`/api/apis/${a.id}/test`, { body: {} }), (r) => {
                  const t = r as { ok: boolean; status?: number; error?: string };
                  return t.error ? `✗ ${t.error}` : `${t.ok ? "✓" : "•"} GET ${a.baseUrl} → ${t.status}`;
                })}>Test</Button>
                {a.docsUrl && (
                  <Button variant="subtle" className={smallBtn} onClick={act(a.id, () => api(`/api/apis/${a.id}/docs`, { body: {} }), (r) => `Docs refreshed · ${Math.round((r as { docsChars: number }).docsChars / 1000)}k chars`)}>Refresh docs</Button>
                )}
                <Button variant="subtle" className={smallBtn} onClick={act(a.id, () => api(`/api/apis/${a.id}`, { method: "PATCH", body: { enabled: !a.enabled } }))}>{a.enabled ? "Turn off" : "Turn on"}</Button>
                <Button variant="subtle" className={`${smallBtn} text-red-300`} onClick={act(a.id, () => api(`/api/apis/${a.id}`, { method: "DELETE" }))}>Remove</Button>
              </div>
            </ItemRow>
          ))}
        </RowList>
      )}
      {!apis.length && !adding && (
        <p className="px-1 text-[13px] text-zinc-500">Connect any HTTP API (your hosting provider, Scalemax, an in-house API…) with its key and docs. The assistant and the technician read the docs and call it for you. Tip: paste an API link and its key in a chat and it offers to set it up.</p>
      )}
    </section>
  );
}
