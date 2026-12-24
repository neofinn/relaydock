"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/client/api";
import { Badge, Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { LLM_SERVICES, type LlmService } from "@/lib/catalog";
import { ItemRow, RowList, SectionHead, smallBtn } from "./Row";

interface Provider { id: string; kind: string; label: string; baseUrl: string | null; model: string; isDefault: boolean; keyHint: string | null; options: Record<string, unknown> }

const select = "min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3";

interface DetectedProvider {
  service: string;
  label: string;
  keyOk: boolean;
  keyType: string | null;
  balance: string | null;
  models: Array<{ id: string; kind: "anthropic" | "openai_compatible"; baseUrl: string | null }>;
  recommended: string | null;
  notes: string[];
}

/** ScaleMax (the default): paste the key and everything else is worked out — service, endpoint, protocol and models. */
function QuickProvider({ service, onDone }: { service: LlmService; onDone: () => void }) {
  const [apiKey, setApiKey] = useState("");
  const [found, setFound] = useState<DetectedProvider | null>(null);
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState<"detect" | "save" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const detect = useCallback(async (key: string) => {
    setErr(null);
    setBusy("detect");
    try {
      const d = await api<DetectedProvider>("/api/providers/detect", { body: { apiKey: key, service: service.id } });
      setFound(d);
      setModel(d.recommended ?? "");
      return d;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  }, []);

  // Detect as soon as a whole key is pasted.
  useEffect(() => {
    const key = apiKey.trim();
    setFound(null);
    if (key.length < 16) return;
    const t = setTimeout(() => void detect(key), 500);
    return () => clearTimeout(t);
  }, [apiKey, detect, service.id]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const d = found ?? (await detect(apiKey.trim()));
    if (!d) return;
    if (!d.keyOk) return setErr(d.notes[0] ?? "That key didn't work");
    const m = d.models.find((x) => x.id === (model || d.recommended));
    if (!m) return setErr("Pick a model");
    setBusy("save");
    try {
      await api("/api/providers", {
        body: {
          kind: m.kind,
          label: `${d.label} · ${m.id}`.slice(0, 80),
          model: m.id,
          baseUrl: m.baseUrl,
          apiKey: apiKey.trim(),
          options: m.kind === "anthropic" ? { effort: "high" } : {},
          // Every model on the same endpoint, so chats can switch between them without adding the key again.
          models: d.models.filter((x) => x.kind === m.kind && x.baseUrl === m.baseUrl).map((x) => x.id),
        },
      });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-xs text-zinc-400">
        {service.blurb}.{" "}
        <a className="text-sky-400 underline" href={service.keyUrl} target="_blank" rel="noreferrer">Get a {service.name} key</a>
      </p>
      <Field label="API key" hint="Paste the key; the endpoint, models and protocol are detected. Keys from other services are recognised too.">
        <Input type="password" required value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" placeholder="Paste key" />
      </Field>
      {busy === "detect" && <p className="text-sm text-zinc-400">Checking the key…</p>}
      {found && (
        <div className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <b>{found.service}</b>
            <Badge tone={found.keyOk ? "green" : "red"}>{found.keyOk ? "key works" : "key not accepted"}</Badge>
            {found.keyType && <span className="text-xs text-zinc-400">{found.keyType}</span>}
          </p>
          {found.balance && <p className="text-xs text-zinc-400">{found.balance}</p>}
          {found.notes.map((n) => <p key={n} className="text-xs text-zinc-400">{n}</p>)}
          {found.models.length > 0 && (
            <Field label={`Model (${found.models.length} available)`}>
              <select className={select} value={model} onChange={(e) => setModel(e.target.value)}>
                {found.models.map((m) => <option key={m.id} value={m.id}>{m.id}{m.id === found.recommended ? " (recommended)" : ""}</option>)}
              </select>
            </Field>
          )}
        </div>
      )}
      <ErrorText>{err}</ErrorText>
      <Button type="submit" className="w-full" disabled={!!busy || (found !== null && !found.keyOk)}>
        {busy === "save" ? "Saving…" : "Save provider"}
      </Button>
    </form>
  );
}

function ProviderForm({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<string>("scalemax");
  const service = LLM_SERVICES.find((x) => x.id === mode);
  const kind = mode === "manual_anthropic" ? "anthropic" : "openai_compatible";
  const [label, setLabel] = useState("Claude");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("claude-opus-5-5");
  const [apiKey, setApiKey] = useState("");
  const [effort, setEffort] = useState("high");
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      await api("/api/providers", {
        body: {
          kind,
          label,
          model,
          baseUrl: baseUrl || null,
          apiKey: apiKey || undefined,
          options: kind === "anthropic" ? { effort } : {},
        },
      });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <Card>
      <div className="space-y-3">
        <Field label="Service">
          <select
            className={select}
            value={mode}
            onChange={(e) => {
              const k = e.target.value;
              setMode(k);
              setLabel(k === "manual_anthropic" ? "Claude-compatible" : "OpenAI-compatible");
              setModel(k === "manual_anthropic" ? "claude-opus-5-5" : "");
            }}
          >
            {LLM_SERVICES.map((x) => (
              <option key={x.id} value={x.id}>{x.id === "scalemax" ? `${x.name} (default)` : x.name}</option>
            ))}
            <option value="manual_openai">Other OpenAI-compatible API (enter URL and model)</option>
            <option value="manual_anthropic">Other Anthropic-compatible API (enter URL and model)</option>
          </select>
        </Field>
        {service ? (
          <QuickProvider key={service.id} service={service} onDone={onDone} />
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <Field label="Label"><Input required value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
            <Field
              label={kind === "anthropic" ? "Base URL (optional)" : "Base URL"}
              hint={kind === "anthropic" ? "Leave empty for api.anthropic.com" : "e.g. https://api.openai.com/v1 or https://openrouter.ai/api/v1"}
            >
              <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required={kind !== "anthropic"} type="url" autoCapitalize="off" />
            </Field>
            <Field label="Model"><Input required value={model} onChange={(e) => setModel(e.target.value)} autoCapitalize="off" autoCorrect="off" /></Field>
            <Field label="API key" hint="Encrypted on the server; never sent back to this device.">
              <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} required={kind === "anthropic"} autoComplete="off" />
            </Field>
            {kind === "anthropic" && (
              <Field label="Effort">
                <select className={select} value={effort} onChange={(e) => setEffort(e.target.value)}>
                  {["low", "medium", "high", "xhigh", "max"].map((x) => <option key={x}>{x}</option>)}
                </select>
              </Field>
            )}
            <ErrorText>{err}</ErrorText>
            <Button type="submit" className="w-full">Save provider</Button>
          </form>
        )}
      </div>
    </Card>
  );
}


/** Model providers: compact rows (tap for Test / Make default / Remove) and the add form. */
export function Models() {
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => setProviders((await api<{ providers: Provider[] }>("/api/providers")).providers), []);
  useEffect(() => void load().catch((e) => setErr((e as Error).message)), [load]);
  const act = (key: string, fn: () => Promise<unknown>, ok?: (r: unknown) => string) => async () => {
    setErr(null);
    try {
      const r = await fn();
      if (ok) setMsg((m) => ({ ...m, [key]: ok(r) }));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <section className="space-y-2">
      <SectionHead title="Model providers" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Add"}</Button>} />
      <ErrorText>{err}</ErrorText>
      {adding && <ProviderForm onDone={() => { setAdding(false); void load(); }} />}
      {providers && providers.length > 0 && (
        <RowList>
          {providers.map((p) => (
            <ItemRow
              key={p.id}
              title={p.model}
              detail={`${p.label.split(" · ")[0]} · key ${p.keyHint ?? "none"}`}
              badges={<>{p.isDefault && <Badge tone="sky">default</Badge>}<Badge>{p.kind === "anthropic" ? "Anthropic" : "OpenAI"}</Badge></>}
            >
              <p className="break-all text-[12px] text-zinc-500">{p.baseUrl ?? "api.anthropic.com"}</p>
              <DefaultModel provider={p} onSaved={() => void load()} />
              {msg[p.id] && <p className="text-[12px] text-zinc-400">{msg[p.id]}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="subtle" className={smallBtn} onClick={act(p.id, () => api(`/api/providers/${p.id}/test`, { body: {} }), (r) => {
                  const t = r as { ok: boolean; error?: string; models?: string[]; modelFound?: boolean };
                  return t.ok ? `✓ Connected · ${t.models?.length ?? 0} models${t.modelFound === false ? " · model not listed" : ""}` : `✗ ${t.error}`;
                })}>Test</Button>
                {!p.isDefault && <Button variant="subtle" className={smallBtn} onClick={act(p.id, () => api(`/api/providers/${p.id}`, { method: "PATCH", body: { isDefault: true } }))}>Make default</Button>}
                <Button variant="subtle" className={`${smallBtn} text-red-300`} onClick={act(p.id, () => api(`/api/providers/${p.id}`, { method: "DELETE" }))}>Remove</Button>
              </div>
            </ItemRow>
          ))}
        </RowList>
      )}
      {providers?.length === 0 && !adding && <p className="px-1 text-[13px] text-zinc-500">Add an Anthropic API key or any OpenAI-compatible endpoint.</p>}
    </section>
  );
}

/** Change which of the API's models new chats start with. Each chat can still pick any model from its header. */
function DefaultModel({ provider, onSaved }: { provider: Provider; onSaved: () => void }) {
  const [models, setModels] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const load = useCallback(
    async (refresh = false) => {
      setErr(null);
      try {
        const r = await api<{ models: string[]; error: string | null }>(`/api/providers/${provider.id}/models${refresh ? "?refresh=1" : ""}`);
        setModels(r.models);
        if (r.error) setErr(`Couldn't refresh the list: ${r.error}`);
      } catch (e) {
        setErr((e as Error).message);
      }
    },
    [provider.id],
  );
  useEffect(() => void load(), [load]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-[13px] text-zinc-400">Default model</span>
        <select
          className="min-h-9 min-w-0 flex-1 rounded-lg border border-white/10 bg-white/5 px-2 text-[13px]"
          value={provider.model}
          disabled={!models}
          onChange={async (e) => {
            setErr(null);
            setSaved(false);
            try {
              await api(`/api/providers/${provider.id}`, { method: "PATCH", body: { model: e.target.value } });
              setSaved(true);
              onSaved();
            } catch (er) {
              setErr((er as Error).message);
            }
          }}
        >
          {(models ?? [provider.model]).map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <button type="button" onClick={() => void load(true)} className="shrink-0 px-1 text-[12px] text-sky-400">Refresh</button>
      </div>
      <p className="text-[12px] text-zinc-500">
        {models ? `${models.length} model${models.length === 1 ? "" : "s"} on this API. ` : "Loading models… "}
        Any of them can be picked in a chat from the model name at the top.
      </p>
      {saved && <p className="text-[12px] text-emerald-300">✓ New chats start with {provider.model}</p>}
      {err && <p className="text-[12px] text-amber-300">{err}</p>}
    </div>
  );
}
