"use client";
import { useState } from "react";
import type { ToolCallView } from "@/lib/events";
import { api } from "@/lib/client/api";
import { CommandLog } from "./CommandLog";
import { Badge, Button, cx } from "./ui";

const STATUS: Record<ToolCallView["status"], { label: string; tone: "zinc" | "green" | "amber" | "red" | "sky" }> = {
  pending_approval: { label: "Needs approval", tone: "amber" },
  approved: { label: "Approved", tone: "sky" },
  running: { label: "Running", tone: "sky" },
  succeeded: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "red" },
  denied: { label: "Denied", tone: "zinc" },
};

function InputPreview({ call }: { call: ToolCallView }) {
  const i = (call.input ?? {}) as Record<string, unknown>;
  if (call.name === "write_file") {
    return (
      <div className="space-y-1">
        <p className="font-mono text-[12px] text-zinc-400">{String(i.path)}</p>
        <pre className="max-h-64 overflow-auto rounded-lg bg-black/50 p-2 font-mono text-[12px] text-emerald-200/90">{String(i.content ?? "")}</pre>
      </div>
    );
  }
  if (call.name === "edit_file") {
    return (
      <div className="space-y-1 font-mono text-[12px]">
        <p className="text-zinc-400">{String(i.path)}</p>
        <pre className="max-h-40 overflow-auto rounded-lg bg-red-500/10 p-2 text-red-200">{String(i.old_string ?? "").replace(/^/gm, "- ")}</pre>
        <pre className="max-h-40 overflow-auto rounded-lg bg-emerald-500/10 p-2 text-emerald-200">{String(i.new_string ?? "").replace(/^/gm, "+ ")}</pre>
      </div>
    );
  }
  if (call.name === "run_command") {
    return <pre className="overflow-x-auto rounded-lg bg-black/50 p-2 font-mono text-[12px] text-zinc-200">$ {String(i.command)}{i.cwd ? `\n# cwd: ${String(i.cwd)}` : ""}</pre>;
  }
  return <pre className="max-h-48 overflow-auto rounded-lg bg-black/50 p-2 font-mono text-[12px] text-zinc-300">{JSON.stringify(call.input, null, 2)}</pre>;
}

export function ToolCard({ call, liveOutput }: { call: ToolCallView; liveOutput?: string }) {
  const pending = call.status === "pending_approval";
  const [open, setOpen] = useState(pending);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [denyNote, setDenyNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const isCommand = ["run_command", "git_clone", "git_push"].includes(call.name);
  const output = liveOutput ?? call.output ?? "";
  const s = STATUS[call.status];

  async function decide(approve: boolean, note?: string) {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/tool-calls/${call.id}/decision`, { body: { approve, note: note || undefined } });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setConfirming(false);
      setDenyNote(null);
    }
  }

  const border = pending
    ? call.risk === "destructive"
      ? "border-red-500/60 bg-red-950/30"
      : "border-amber-500/50 bg-amber-950/20"
    : "border-white/10 bg-zinc-900/60";

  return (
    <div className={cx("rounded-2xl border", border)}>
      <button className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left" onClick={() => setOpen((o) => !o)}>
        <span className={cx("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[13px]", call.risk === "read" ? "bg-white/10" : call.risk === "write" ? "bg-amber-500/20" : "bg-red-500/25")}>
          {isCommand ? "›_" : call.name.startsWith("mcp_") ? "⧉" : call.name.startsWith("github") || call.name.startsWith("git_") ? "⎇" : "▤"}
        </span>
        <span className={cx("min-w-0 flex-1 truncate text-[14px]", isCommand && "font-mono text-[13px]")}>{call.title}</span>
        {call.status === "running" ? <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" /> : <Badge tone={s.tone}>{s.label}</Badge>}
      </button>

      {open && (
        <div className="space-y-2 px-3 pb-3">
          {(pending || !isCommand) && <InputPreview call={call} />}
          {call.inputError && <p className="text-[12px] text-red-300">{call.inputError}</p>}
          {isCommand && (call.status === "running" || output) && <CommandLog text={output} live={call.status === "running"} />}
          {isCommand && call.exitCode !== null && call.status !== "running" && <p className="text-[11px] text-zinc-500">exit code {call.exitCode}</p>}
          {!isCommand && call.result && call.status !== "pending_approval" && (
            <pre className={cx("max-h-48 overflow-auto whitespace-pre-wrap rounded-lg p-2 font-mono text-[12px]", call.isError ? "bg-red-500/10 text-red-200" : "bg-black/40 text-zinc-300")}>{call.result}</pre>
          )}
        </div>
      )}

      {pending && (
        <div className="space-y-2 border-t border-white/10 px-3 py-3">
          <p className={cx("text-[13px]", call.risk === "destructive" ? "text-red-300" : "text-amber-200")}>
            {call.risk === "destructive" ? "⚠︎ Destructive action" : "This action changes your project"}
            {call.reason ? ` — ${call.reason}` : ""}. Review before approving.
          </p>
          {denyNote !== null ? (
            <div className="flex gap-2">
              <input
                autoFocus
                value={denyNote}
                onChange={(e) => setDenyNote(e.target.value)}
                placeholder="Optional: tell the assistant why"
                className="min-h-11 flex-1 rounded-xl border border-white/10 bg-white/5 px-3 text-[16px]"
              />
              <Button variant="subtle" disabled={busy} onClick={() => decide(false, denyNote)}>Deny</Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button variant="subtle" className="flex-1" disabled={busy} onClick={() => setDenyNote("")}>Deny</Button>
              {call.risk === "destructive" && !confirming ? (
                <Button variant="danger" className="flex-1" disabled={busy} onClick={() => setConfirming(true)}>Approve…</Button>
              ) : (
                <Button variant={call.risk === "destructive" ? "danger" : "primary"} className="flex-1" disabled={busy} onClick={() => decide(true)}>
                  {confirming ? "Tap to confirm" : "Approve"}
                </Button>
              )}
            </div>
          )}
          {err && <p className="text-[12px] text-red-300">{err}</p>}
        </div>
      )}
    </div>
  );
}
