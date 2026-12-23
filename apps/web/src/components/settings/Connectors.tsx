"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { Badge, Button, ErrorText } from "@/components/ui";
import { McpCatalog } from "@/components/McpCatalog";
import { Dot, ItemRow, RowList, SectionHead, smallBtn } from "./Row";

interface Connector { id: string; name: string; url: string; enabled: boolean; autoApproveReads: boolean; tokenHint: string | null; authType: "token" | "oauth"; signedIn: boolean }

/** MCP connectors: one short row each (tap for its switches and buttons), and the catalog to add more. */
export function Connectors() {
  const [connectors, setConnectors] = useState<Connector[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(async () => setConnectors((await api<{ connectors: Connector[] }>("/api/mcp")).connectors), []);
  useEffect(() => void load().catch((e) => setErr((e as Error).message)), [load]);
  // Back from an MCP sign-in page: ?mcp=connected:Name | denied:… | error:…
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("mcp");
    if (!v) return;
    const [kind, ...rest] = v.split(":");
    const text = rest.join(":");
    setNote(kind === "connected" ? `✓ ${text} connected. Its tools are now available in chats.` : kind === "denied" ? `Sign-in was cancelled (${text}).` : `Sign-in failed: ${text}`);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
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
      <SectionHead title="MCP connectors" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(!adding)}>{adding ? "Done" : "Add"}</Button>} />
      {note && <p className="px-1 text-[13px] text-zinc-300">{note}</p>}
      <ErrorText>{err}</ErrorText>
      {(adding || connectors?.length === 0) && <McpCatalog added={(connectors ?? []).map((c) => c.url)} onDone={() => { setAdding(false); void load(); }} />}
      {connectors && connectors.length > 0 && (
        <RowList>
          {connectors.map((c) => (
            <ItemRow
              key={c.id}
              title={c.name}
              detail={c.url.replace(/^https?:\/\//, "")}
              badges={
                <>
                  {c.authType === "oauth" && !c.signedIn && <Badge tone="amber">sign in</Badge>}
                  <Dot on={c.enabled} title={c.enabled ? "on" : "off"} />
                </>
              }
            >
              <label className="flex items-center gap-2 text-[13px] text-zinc-300">
                <input type="checkbox" checked={c.autoApproveReads} onChange={act(c.id, () => api(`/api/mcp/${c.id}`, { method: "PATCH", body: { autoApproveReads: !c.autoApproveReads } }))} />
                Run read-only tools without asking
              </label>
              {c.authType === "oauth" && <p className="text-[12px] text-zinc-500">{c.signedIn ? "Signed in" : "Not signed in"}</p>}
              {msg[c.id] && <p className="whitespace-pre-wrap text-[12px] text-zinc-400">{msg[c.id]}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="subtle" className={smallBtn} onClick={act(c.id, () => api(`/api/mcp/${c.id}/test`, { body: {} }), (r) => {
                  const t = r as { ok: boolean; error?: string; tools?: Array<{ name: string; readOnly: boolean; destructive: boolean }> };
                  return t.ok ? `✓ ${t.tools?.length} tools: ${t.tools?.map((x) => `${x.name}${x.readOnly ? " (read)" : x.destructive ? " (destructive)" : ""}`).join(", ")}` : `✗ ${t.error}`;
                })}>Test</Button>
                {c.authType === "oauth" && (
                  <Button variant={c.signedIn ? "subtle" : "primary"} className={smallBtn} onClick={act(c.id, async () => {
                    const r = await api<{ authorizeUrl: string | null }>(`/api/mcp/${c.id}/oauth`, { body: {} });
                    if (r.authorizeUrl) window.location.href = r.authorizeUrl;
                  }, () => "Still signed in.")}>{c.signedIn ? "Sign in again" : "Sign in"}</Button>
                )}
                <Button variant="subtle" className={smallBtn} onClick={act(c.id, () => api(`/api/mcp/${c.id}`, { method: "PATCH", body: { enabled: !c.enabled } }))}>{c.enabled ? "Turn off" : "Turn on"}</Button>
                <Button variant="subtle" className={`${smallBtn} text-red-300`} onClick={act(c.id, () => api(`/api/mcp/${c.id}`, { method: "DELETE" }))}>Remove</Button>
              </div>
            </ItemRow>
          ))}
        </RowList>
      )}
    </section>
  );
}
