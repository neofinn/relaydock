"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import { Badge, Button, ErrorText } from "@/components/ui";
import { cx } from "@/components/ui";
import { smallBtn } from "./Row";

interface AppState {
  id: string;
  name: string;
  description: string;
  memory: string;
  login: string;
  webPort: number;
  installed: boolean;
  running: number;
  total: number;
  busy: string | null;
  log: string;
}

const BUSY_LABEL: Record<string, string> = { install: "Installing… (downloads a few GB, can take 10+ minutes)", start: "Switching on…", stop: "Switching off…" };

/** Optional apps on this server (QuantDinger, …): install once, then switch on and off to free memory. */
export function ServerApps({ gatewayId }: { gatewayId: string }) {
  const [apps, setApps] = useState<AppState[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showLog, setShowLog] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ apps: AppState[] }>(`/api/gateways/${gatewayId}/apps`);
      setApps(r.apps);
      setErr(null);
      if (timer.current) clearTimeout(timer.current);
      if (r.apps.some((a) => a.busy)) timer.current = setTimeout(() => void load(), 5000);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [gatewayId]);
  useEffect(() => {
    void load();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  const act = async (app: string, action: "install" | "start" | "stop") => {
    setErr(null);
    try {
      await api(`/api/gateways/${gatewayId}/apps`, { body: { app, action } });
    } catch (e) {
      setErr((e as Error).message);
    }
    await load();
  };

  return (
    <div className="space-y-2">
      <p className="text-[13px] font-medium text-zinc-300">Apps on this server</p>
      <ErrorText>{err}</ErrorText>
      {!apps && !err && <p className="text-[12px] text-zinc-500">Checking…</p>}
      {apps?.map((a) => {
        const on = a.running > 0;
        return (
          <div key={a.id} className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-zinc-100">
                  {a.name}{" "}
                  {a.installed && <Badge tone={on ? "green" : "zinc"}>{on ? `on · ${a.running}/${a.total} services` : "off"}</Badge>}
                </p>
                <p className="text-[12px] text-zinc-400">{a.description} Needs {a.memory} of memory while on.</p>
              </div>
              {a.installed && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={`${a.name} on/off`}
                  disabled={!!a.busy}
                  onClick={() => void act(a.id, on ? "stop" : "start")}
                  className={cx("relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50", on ? "bg-emerald-500" : "bg-white/15")}
                >
                  <span className={cx("absolute top-0.5 h-6 w-6 rounded-full bg-white transition-all", on ? "left-[22px]" : "left-0.5")} />
                </button>
              )}
            </div>
            {a.busy ? (
              <p className="text-[12px] text-sky-300">{BUSY_LABEL[a.busy] ?? "Working…"}</p>
            ) : !a.installed ? (
              <Button variant="subtle" className={smallBtn} onClick={() => void act(a.id, "install")}>Install {a.name}</Button>
            ) : (
              <p className="text-[12px] text-zinc-500">{a.login}. Web interface on port {a.webPort}: ask the Technician to publish it at a domain.</p>
            )}
            {a.log && (
              <button type="button" className="text-[12px] text-sky-400 underline" onClick={() => setShowLog(showLog === a.id ? null : a.id)}>
                {showLog === a.id ? "Hide log" : "Show log"}
              </button>
            )}
            {showLog === a.id && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-black/40 p-2 text-[11px] text-zinc-400">{a.log}</pre>}
          </div>
        );
      })}
    </div>
  );
}
