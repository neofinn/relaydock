"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api } from "@/lib/client/api";
import { Badge, Button, Card, ErrorText, Field, Header, Input, Page } from "@/components/ui";

interface Provider { id: string; kind: string; label: string; baseUrl: string | null; model: string; isDefault: boolean; keyHint: string | null; options: Record<string, unknown> }
interface Connector { id: string; name: string; url: string; enabled: boolean; autoApproveReads: boolean; tokenHint: string | null }
interface Gateway { id: string; label: string; url: string }
interface Github { connected: boolean; login: string | null; method: string | null; oauthAvailable: boolean }

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-[13px] font-semibold uppercase tracking-wide text-zinc-500">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const select = "min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3";

function ProviderForm({ onDone }: { onDone: () => void }) {
  const [kind, setKind] = useState<"anthropic" | "openai_compatible">("anthropic");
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
      <form onSubmit={submit} className="space-y-3">
        <Field label="Type">
          <select
            className={select}
            value={kind}
            onChange={(e) => {
              const k = e.target.value as typeof kind;
              setKind(k);
              setLabel(k === "anthropic" ? "Claude" : "OpenAI-compatible");
              setModel(k === "anthropic" ? "claude-opus-5-5" : "");
            }}
          >
            <option value="anthropic">Anthropic Messages API</option>
            <option value="openai_compatible">OpenAI-compatible API</option>
          </select>
        </Field>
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
    </Card>
  );
}

export default function Settings() {
  const router = useRouter();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [gateways, setGateways] = useState<Gateway[]>([]);
  const [github, setGithub] = useState<Github | null>(null);
  const [adding, setAdding] = useState<"provider" | "mcp" | "gateway" | null>(null);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [pat, setPat] = useState("");
  const [mcp, setMcp] = useState({ name: "", url: "", token: "" });
  const [gw, setGw] = useState({ label: "My VPS", url: "", secret: "" });

  const load = useCallback(async () => {
    const [p, c, g, h] = await Promise.all([
      api<{ providers: Provider[] }>("/api/providers"),
      api<{ connectors: Connector[] }>("/api/mcp"),
      api<{ gateways: Gateway[] }>("/api/gateways"),
      api<Github>("/api/github"),
    ]);
    setProviders(p.providers);
    setConnectors(c.connectors);
    setGateways(g.gateways);
    setGithub(h);
  }, []);
  useEffect(() => {
    void load().catch((e) => setErr(e.message));
    const q = new URLSearchParams(window.location.search).get("github");
    if (q) setMsg((m) => ({ ...m, github: q === "connected" ? "GitHub connected" : `GitHub: ${q.replace(/_/g, " ")}` }));
  }, [load]);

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
    <Page>
      <Header title="Settings" />
      <div className="space-y-6 p-3">
        <ErrorText>{err}</ErrorText>

        <Section title="Model providers" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(adding === "provider" ? null : "provider")}>{adding === "provider" ? "Cancel" : "Add"}</Button>}>
          {adding === "provider" && <ProviderForm onDone={() => { setAdding(null); void load(); }} />}
          {providers.map((p) => (
            <Card key={p.id} className="space-y-2">
              <div className="flex items-center gap-2">
                <p className="flex-1 font-medium">{p.label}</p>
                {p.isDefault && <Badge tone="sky">default</Badge>}
                <Badge>{p.kind === "anthropic" ? "Anthropic" : "OpenAI-compat"}</Badge>
              </div>
              <p className="break-all text-[13px] text-zinc-400">{p.model}{p.baseUrl ? ` @ ${p.baseUrl}` : ""} · key {p.keyHint ?? "none"}</p>
              {msg[p.id] && <p className="text-[12px] text-zinc-400">{msg[p.id]}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(p.id, () => api(`/api/providers/${p.id}/test`, { body: {} }), (r) => {
                  const t = r as { ok: boolean; error?: string; models?: string[]; modelFound?: boolean };
                  return t.ok ? `✓ Connected · ${t.models?.length ?? 0} models${t.modelFound === false ? " · model not listed" : ""}` : `✗ ${t.error}`;
                })}>Test</Button>
                {!p.isDefault && <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(p.id, () => api(`/api/providers/${p.id}`, { method: "PATCH", body: { isDefault: true } }))}>Make default</Button>}
                <Button variant="subtle" className="min-h-9 text-[13px] text-red-300" onClick={act(p.id, () => api(`/api/providers/${p.id}`, { method: "DELETE" }))}>Remove</Button>
              </div>
            </Card>
          ))}
          {providers.length === 0 && adding !== "provider" && <p className="px-1 text-[13px] text-zinc-500">Add an Anthropic API key or any OpenAI-compatible endpoint.</p>}
        </Section>

        <Section title="GitHub">
          <Card className="space-y-3">
            {github?.connected ? (
              <div className="flex items-center gap-2">
                <p className="flex-1">Connected as <span className="font-medium">@{github.login}</span> <span className="text-[12px] text-zinc-500">({github.method})</span></p>
                <Button variant="subtle" className="min-h-9 text-[13px] text-red-300" onClick={act("github", () => api("/api/github", { method: "DELETE" }))}>Disconnect</Button>
              </div>
            ) : (
              <>
                {github?.oauthAvailable && <a href="/api/github/oauth/start" className="flex min-h-11 items-center justify-center rounded-xl bg-white text-[15px] font-medium text-black">Connect with GitHub</a>}
                <form onSubmit={(e) => { e.preventDefault(); void act("github", () => api("/api/github", { body: { token: pat } }), () => "Connected")().then(() => setPat("")); }} className="space-y-2">
                  <Field label="Personal access token" hint="Fine-grained token with Contents and Pull requests read/write on the repos you want to use.">
                    <Input type="password" value={pat} onChange={(e) => setPat(e.target.value)} autoComplete="off" />
                  </Field>
                  <Button type="submit" variant="subtle" className="w-full" disabled={pat.length < 10}>Save token</Button>
                </form>
              </>
            )}
            {msg.github && <p className="text-[12px] text-zinc-400">{msg.github}</p>}
          </Card>
        </Section>

        <Section title="VPS environment gateways" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(adding === "gateway" ? null : "gateway")}>{adding === "gateway" ? "Cancel" : "Add"}</Button>}>
          {adding === "gateway" && (
            <Card>
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act("gw", () => api("/api/gateways", { body: gw }))().then(() => setAdding(null)); }}>
                <Field label="Label"><Input value={gw.label} onChange={(e) => setGw({ ...gw, label: e.target.value })} /></Field>
                <Field label="Gateway URL" hint="Put the gateway behind HTTPS (e.g. Caddy) on your VPS."><Input type="url" required value={gw.url} onChange={(e) => setGw({ ...gw, url: e.target.value })} placeholder="https://vps.example.com" autoCapitalize="off" /></Field>
                <Field label="Shared secret (RD_GATEWAY_SECRET)" hint="At least 32 characters. Encrypted at rest."><Input type="password" required minLength={32} value={gw.secret} onChange={(e) => setGw({ ...gw, secret: e.target.value })} autoComplete="off" /></Field>
                <Button type="submit" className="w-full">Save gateway</Button>
              </form>
            </Card>
          )}
          {gateways.map((g) => (
            <Card key={g.id} className="space-y-2">
              <p className="font-medium">{g.label}</p>
              <p className="break-all text-[13px] text-zinc-400">{g.url}</p>
              {msg[g.id] && <p className="text-[12px] text-zinc-400">{msg[g.id]}</p>}
              <div className="flex gap-2">
                <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(g.id, () => api(`/api/gateways/${g.id}/test`, { body: {} }), (r) => {
                  const t = r as { ok: boolean; error?: string; environments?: number };
                  return t.ok ? `✓ Authenticated · ${t.environments} environments` : `✗ ${t.error}`;
                })}>Test</Button>
                <Button variant="subtle" className="min-h-9 text-[13px] text-red-300" onClick={act(g.id, () => api(`/api/gateways/${g.id}`, { method: "DELETE" }))}>Remove</Button>
              </div>
            </Card>
          ))}
        </Section>

        <Section title="MCP connectors" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(adding === "mcp" ? null : "mcp")}>{adding === "mcp" ? "Cancel" : "Add"}</Button>}>
          {adding === "mcp" && (
            <Card>
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act("mcp", () => api("/api/mcp", { body: { ...mcp, token: mcp.token || undefined } }))().then(() => { setAdding(null); setMcp({ name: "", url: "", token: "" }); }); }}>
                <Field label="Name"><Input required value={mcp.name} onChange={(e) => setMcp({ ...mcp, name: e.target.value })} placeholder="linear" /></Field>
                <Field label="Server URL" hint="Remote MCP server (Streamable HTTP or SSE)."><Input type="url" required value={mcp.url} onChange={(e) => setMcp({ ...mcp, url: e.target.value })} placeholder="https://mcp.example.com/mcp" autoCapitalize="off" /></Field>
                <Field label="Bearer token (optional)"><Input type="password" value={mcp.token} onChange={(e) => setMcp({ ...mcp, token: e.target.value })} autoComplete="off" /></Field>
                <Button type="submit" className="w-full">Save connector</Button>
              </form>
            </Card>
          )}
          {connectors.map((c) => (
            <Card key={c.id} className="space-y-2">
              <div className="flex items-center gap-2">
                <p className="flex-1 font-medium">{c.name}</p>
                <Badge tone={c.enabled ? "green" : "zinc"}>{c.enabled ? "on" : "off"}</Badge>
              </div>
              <p className="break-all text-[13px] text-zinc-400">{c.url}</p>
              <label className="flex items-center gap-2 text-[13px] text-zinc-300">
                <input type="checkbox" checked={c.autoApproveReads} onChange={act(c.id, () => api(`/api/mcp/${c.id}`, { method: "PATCH", body: { autoApproveReads: !c.autoApproveReads } }))} />
                Run read-only tools without asking
              </label>
              {msg[c.id] && <p className="whitespace-pre-wrap text-[12px] text-zinc-400">{msg[c.id]}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(c.id, () => api(`/api/mcp/${c.id}/test`, { body: {} }), (r) => {
                  const t = r as { ok: boolean; error?: string; tools?: Array<{ name: string; readOnly: boolean; destructive: boolean }> };
                  return t.ok ? `✓ ${t.tools?.length} tools: ${t.tools?.map((x) => `${x.name}${x.readOnly ? " (read)" : x.destructive ? " (destructive)" : ""}`).join(", ")}` : `✗ ${t.error}`;
                })}>Test</Button>
                <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(c.id, () => api(`/api/mcp/${c.id}`, { method: "PATCH", body: { enabled: !c.enabled } }))}>{c.enabled ? "Disable" : "Enable"}</Button>
                <Button variant="subtle" className="min-h-9 text-[13px] text-red-300" onClick={act(c.id, () => api(`/api/mcp/${c.id}`, { method: "DELETE" }))}>Remove</Button>
              </div>
            </Card>
          ))}
        </Section>

        <Section title="Account">
          <Button variant="subtle" className="w-full" onClick={async () => { await api("/api/auth/logout", { body: {} }); router.replace("/login"); }}>Sign out</Button>
        </Section>
      </div>
    </Page>
  );
}
