"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { Badge, Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { AppUpdate } from "@/components/AppUpdate";
import { ServerApps } from "./ServerApps";
import { ItemRow, RowList, SectionHead, selectCls, smallBtn } from "./Row";
import { NOTES_LIMIT } from "@/lib/technician";

interface Gateway { id: string; label: string; url: string; technicianMode: "off" | "ask" | "auto"; shared: boolean }

/** VPS environment gateways: the server, its technician, terminal and app updates. */
export function Servers() {
  const router = useRouter();
  const [gateways, setGateways] = useState<Gateway[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [gw, setGw] = useState({ label: "My VPS", url: "", secret: "" });
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => setGateways((await api<{ gateways: Gateway[] }>("/api/gateways")).gateways), []);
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
      <SectionHead title="Servers" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Add"}</Button>} />
      <ErrorText>{err}</ErrorText>
      {adding && (
        <Card>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act("gw", () => api("/api/gateways", { body: gw }))().then(() => setAdding(false)); }}>
            <Field label="Label"><Input value={gw.label} onChange={(e) => setGw({ ...gw, label: e.target.value })} /></Field>
            <Field label="Gateway URL" hint="Put the gateway behind HTTPS (e.g. Caddy) on your VPS."><Input type="url" required value={gw.url} onChange={(e) => setGw({ ...gw, url: e.target.value })} placeholder="https://vps.example.com" autoCapitalize="off" /></Field>
            <Field label="Shared secret (RD_GATEWAY_SECRET)" hint="At least 32 characters. Encrypted at rest."><Input type="password" required minLength={32} value={gw.secret} onChange={(e) => setGw({ ...gw, secret: e.target.value })} autoComplete="off" /></Field>
            <Button type="submit" className="w-full">Save gateway</Button>
          </form>
        </Card>
      )}
      {gateways && gateways.length > 0 && (
        <RowList>
          {gateways.map((g) =>
            g.shared ? (
              <ItemRow key={g.id} title={g.label} detail="Shared with you by its owner" badges={<Badge tone="sky">shared</Badge>}>
                <p className="text-[13px] text-zinc-400">You were invited to this server: create projects on it from Projects. Its owner looks after the server itself.</p>
              </ItemRow>
            ) : (
              <ItemRow
                key={g.id}
                title={g.label}
                detail={g.url.replace(/^https?:\/\//, "")}
                defaultOpen={gateways.length === 1}
                badges={<Badge tone={g.technicianMode === "off" ? "zinc" : "green"}>{g.technicianMode === "off" ? "technician off" : "technician on"}</Badge>}
              >
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="subtle" className={smallBtn} disabled={g.technicianMode === "off"} onClick={async () => {
                    setErr(null);
                    try {
                      const t = await api<{ id: string }>("/api/technician", { body: { gatewayId: g.id } });
                      router.push(`/chat/${t.id}`);
                    } catch (e) { setErr((e as Error).message); }
                  }}>Technician</Button>
                  <Button variant="subtle" className={smallBtn} disabled={g.technicianMode === "off"} onClick={() => router.push(`/terminal?gateway=${g.id}&back=/settings/servers`)}>Terminal</Button>
                </div>
                <Field label="Technician" hint="Diagnoses and fixes this server with your default model. The watchdog on the server sends it problems automatically.">
                  <select className={selectCls} value={g.technicianMode} onChange={(e) => void act(g.id, () => api(`/api/gateways/${g.id}`, { method: "PATCH", body: { technicianMode: e.target.value } }), () => "Technician mode saved")()}>
                    <option value="ask">Ask me before changing the server</option>
                    <option value="auto">Fix on its own (destructive needs approval)</option>
                    <option value="off">Off (no server commands)</option>
                  </select>
                </Field>
                {g.technicianMode !== "off" && <TechnicianNotes gatewayId={g.id} />}
                {g.technicianMode !== "off" && <AppUpdate gatewayId={g.id} />}
                {g.technicianMode !== "off" && <ServerApps gatewayId={g.id} />}
                {msg[g.id] && <p className="text-[12px] text-zinc-400">{msg[g.id]}</p>}
                <div className="flex gap-2">
                  <Button variant="subtle" className={smallBtn} onClick={act(g.id, () => api(`/api/gateways/${g.id}/test`, { body: {} }), (r) => {
                    const t = r as { ok: boolean; error?: string; environments?: number; hostExec?: boolean };
                    return t.ok
                      ? `✓ Authenticated · ${t.environments} environments · server commands ${t.hostExec ? "available" : "not enabled (RD_HOST_EXEC=1 on the gateway)"}`
                      : `✗ ${t.error}`;
                  })}>Test</Button>
                  <Button variant="subtle" className={`${smallBtn} text-red-300`} onClick={act(g.id, () => api(`/api/gateways/${g.id}`, { method: "DELETE" }))}>Remove</Button>
                </div>
              </ItemRow>
            ),
          )}
        </RowList>
      )}
      {gateways?.length === 0 && !adding && <p className="px-1 text-[13px] text-zinc-500">Connect the Environment Gateway on your VPS to run projects there.</p>}
    </section>
  );
}

/** The technician's own notebook for this server: it keeps it up to date itself; the owner can read and correct it. */
function TechnicianNotes({ gatewayId }: { gatewayId: string }) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    if (!open || notes !== null) return;
    api<{ notes: string }>(`/api/gateways/${gatewayId}`)
      .then((r) => {
        setNotes(r.notes);
        setSaved(r.notes);
      })
      .catch((e) => setStatus((e as Error).message));
  }, [open, notes, gatewayId]);
  if (!open)
    return (
      <Button variant="subtle" className={smallBtn} onClick={() => setOpen(true)}>
        Technician notebook
      </Button>
    );
  return (
    <Field label="Technician notebook" hint="What the technician remembers about this server, read at the start of every job so it doesn't rediscover it. It keeps this up to date; you can correct it.">
      <textarea
        aria-label="Technician notebook"
        value={notes ?? ""}
        disabled={notes === null}
        maxLength={NOTES_LIMIT}
        onChange={(e) => setNotes(e.target.value)}
        rows={8}
        placeholder="Empty: the technician fills it in after its next job."
        className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 font-mono text-[12px] leading-snug focus:border-sky-500 focus:outline-none"
      />
      <div className="mt-1 flex items-center gap-2">
        <Button
          variant="subtle"
          className={smallBtn}
          disabled={notes === null || notes === saved}
          onClick={async () => {
            try {
              await api(`/api/gateways/${gatewayId}`, { method: "PATCH", body: { technicianNotes: notes ?? "" } });
              setSaved(notes ?? "");
              setStatus("Saved");
            } catch (e) {
              setStatus((e as Error).message);
            }
          }}
        >
          Save
        </Button>
        <span className="text-[11px] text-zinc-500">{(notes ?? "").length}/{NOTES_LIMIT}</span>
        {status && <span className="text-[12px] text-zinc-400">{status}</span>}
      </div>
    </Field>
  );
}
