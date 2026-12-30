"use client";
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { ExecFrame } from "@relaydock/shared";
import { api, postStream } from "@/lib/client/api";
import { extractCwd, workspaceRelative, wrapCommand } from "@/lib/app-update";
import { ErrorText, Header, cx } from "@/components/ui";

interface Gateway { id: string; label: string; technicianMode: "off" | "ask" | "auto"; shared?: boolean }
interface Project { id: string; name: string; envState: string }
interface Entry { id: number; prompt: string; command: string; text: string; live: boolean; exit?: number | null }

const PRESETS: Record<"server" | "project", string[]> = {
  server: ["docker ps", "df -h /", "free -m", "cd /opt/relaydock/deploy/hostinger && docker compose ps", "./technician.sh status", "docker compose logs --tail=50 web"],
  project: ["ls -la", "git status", "npm install", "npm run build", "npm test"],
};

function TerminalInner() {
  const router = useRouter();
  const q = useSearchParams();
  const target = q.get("gateway") ? { kind: "server" as const, id: q.get("gateway")! } : q.get("project") ? { kind: "project" as const, id: q.get("project")! } : null;
  const [gateways, setGateways] = useState<Gateway[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [cmd, setCmd] = useState("");
  const [cwd, setCwd] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [histIdx, setHistIdx] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);

  useEffect(() => {
    api<{ gateways: Gateway[] }>("/api/gateways").then((r) => setGateways(r.gateways)).catch(() => {});
    api<{ projects: Project[] }>("/api/projects").then((r) => setProjects(r.projects)).catch(() => {});
  }, []);
  const key = target ? `${target.kind}:${target.id}` : "";
  useEffect(() => {
    setEntries([]);
    setErr(null);
    // Servers start in root's home (the gateway's default); a folder that doesn't exist there falls back to /.
    setCwd(target?.kind === "server" ? "/root" : target ? "." : null);
    abort.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [entries]);

  const name = target?.kind === "server" ? gateways.find((g) => g.id === target.id)?.label ?? "Server" : projects.find((p) => p.id === target?.id)?.name ?? "Project";
  const prompt = target?.kind === "server" ? `root@${name}:${cwd ?? "~"}#` : `${name}:${cwd === "." || !cwd ? "~" : `~/${cwd}`}$`;
  const running = entries.some((e) => e.live);
  const history = entries.map((e) => e.command);

  const run = useCallback(
    async (command: string) => {
      if (!target || !command.trim()) return;
      if (command.trim() === "clear") return setEntries([]);
      const id = nextId.current++;
      const ac = (abort.current = new AbortController());
      setErr(null);
      setEntries((es) => [...es, { id, prompt, command, text: "", live: true }]);
      const update = (fn: (e: Entry) => Entry) => setEntries((es) => es.map((e) => (e.id === id ? fn(e) : e)));
      const path = target.kind === "server" ? `/api/gateways/${target.id}/exec` : `/api/projects/${target.id}/exec`;
      let raw = "";
      try {
        await postStream(
          path,
          { command: wrapCommand(command), label: command, cwd: cwd ?? undefined, timeoutSec: 900 },
          (event, data) => {
            if (event === "frame") {
              const f = data as ExecFrame;
              if (f.type === "stdout" || f.type === "stderr") {
                raw += f.data;
                const shown = extractCwd(raw).text;
                update((e) => ({ ...e, text: shown }));
              } else if (f.type === "exit") update((e) => ({ ...e, exit: f.code }));
              else if (f.type === "error") update((e) => ({ ...e, text: e.text + `\n[error] ${f.message}` }));
            } else if (event === "error") setErr((data as { error: string }).error);
          },
          ac.signal,
        );
        const { cwd: next } = extractCwd(raw);
        if (next) setCwd(target.kind === "server" ? next : (workspaceRelative(next) ?? cwd));
      } catch (e) {
        if (!ac.signal.aborted) setErr((e as Error).message);
        else update((x) => ({ ...x, text: x.text + "\n^C" }));
      } finally {
        update((e) => ({ ...e, live: false }));
      }
    },
    [target, cwd, prompt],
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    const c = cmd;
    setCmd("");
    setHistIdx(null);
    void run(c);
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!history.length) return;
      e.preventDefault();
      const i = histIdx === null ? (e.key === "ArrowUp" ? history.length - 1 : null) : Math.min(history.length, Math.max(0, histIdx + (e.key === "ArrowUp" ? -1 : 1)));
      if (i === null || i >= history.length) {
        setHistIdx(null);
        setCmd("");
      } else {
        setHistIdx(i);
        setCmd(history[i]!);
      }
    } else if (e.key === "c" && e.ctrlKey && running) {
      e.preventDefault();
      abort.current?.abort();
    }
  }

  const serverOptions = gateways.filter((g) => g.technicianMode !== "off" && !g.shared);
  return (
    <div className="flex h-dvh flex-col bg-black">
      <Header
        back={q.get("back") ?? "/settings"}
        title="Terminal"
        right={
          <select
            aria-label="Where to run commands"
            className="max-w-[55vw] rounded-full border border-white/10 bg-white/10 px-3 py-1 text-[13px]"
            value={key}
            onChange={(e) => {
              const [kind, id] = e.target.value.split(":");
              const back = q.get("back");
              router.replace(`/terminal?${kind === "server" ? "gateway" : "project"}=${id}${back ? `&back=${encodeURIComponent(back)}` : ""}`);
            }}
          >
            {!target && <option value="">Choose…</option>}
            {serverOptions.length > 0 && (
              <optgroup label="Server (root)">
                {serverOptions.map((g) => <option key={g.id} value={`server:${g.id}`}>{g.label}</option>)}
              </optgroup>
            )}
            {projects.length > 0 && (
              <optgroup label="Projects">
                {projects.map((p) => <option key={p.id} value={`project:${p.id}`}>{p.name}</option>)}
              </optgroup>
            )}
          </select>
        }
      />
      <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-2 font-mono text-[12.5px] leading-[1.5] text-zinc-300">
        {!target ? (
          <p className="pt-6 text-center font-sans text-[14px] text-zinc-500">Pick the server or a project above.</p>
        ) : (
          <>
            <p className="text-zinc-500">
              {target.kind === "server"
                ? `Commands run as root on ${name}. Be careful: nothing asks for approval here.`
                : `Commands run in ${name}'s environment, in /workspace.`}{" "}
              Each command runs on its own (no interactive programs); <span className="text-zinc-400">cd</span> is remembered.
            </p>
            {entries.map((e) => (
              <div key={e.id} className="mt-2">
                <p className="break-all"><span className={target.kind === "server" ? "text-red-400" : "text-emerald-400"}>{e.prompt}</span> <span className="text-zinc-100">{e.command}</span></p>
                {(e.text || e.live) && <pre className="whitespace-pre-wrap break-all">{e.text}{e.live && <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-zinc-400 align-middle" />}</pre>}
                {!e.live && e.exit != null && e.exit !== 0 && <p className="text-amber-400">[exit {e.exit}]</p>}
              </div>
            ))}
            <ErrorText>{err}</ErrorText>
            <div ref={bottom} />
          </>
        )}
      </div>
      {target && (
        <div className="border-t border-white/10 bg-zinc-950 pb-[env(safe-area-inset-bottom)]">
          <div className="flex gap-1.5 overflow-x-auto px-2 pt-2">
            {PRESETS[target.kind].map((p) => (
              <button key={p} type="button" disabled={running} onClick={() => void run(p)} className="shrink-0 rounded-full bg-white/10 px-3 py-1 font-mono text-[12px] text-zinc-300 disabled:opacity-40">
                {p}
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="flex items-center gap-2 p-2">
            <span className={cx("shrink-0 font-mono text-[13px]", target.kind === "server" ? "text-red-400" : "text-emerald-400")}>{target.kind === "server" ? "#" : "$"}</span>
            <input
              value={cmd}
              onChange={(e) => setCmd(e.target.value)}
              onKeyDown={onKey}
              placeholder={running ? "running… (Stop to cancel)" : "type a command"}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="go"
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-white/5 px-3 font-mono text-[15px] outline-none focus:border-sky-500"
            />
            {running ? (
              <button type="button" onClick={() => abort.current?.abort()} className="min-h-11 rounded-xl bg-red-500/80 px-3 text-[14px] font-medium">Stop</button>
            ) : (
              <button type="submit" disabled={!cmd.trim()} className="min-h-11 rounded-xl bg-sky-500 px-3 text-[14px] font-medium disabled:opacity-40">Run</button>
            )}
          </form>
        </div>
      )}
    </div>
  );
}

export default function TerminalPage() {
  return (
    <Suspense>
      <TerminalInner />
    </Suspense>
  );
}
