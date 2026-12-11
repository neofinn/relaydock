"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { use, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ExecFrame } from "@relaydock/shared";
import { api, postStream, timeAgo } from "@/lib/client/api";
import { CommandLog } from "@/components/CommandLog";
import { NewChatSheet } from "@/components/NewChatSheet";
import { Badge, Button, Card, ErrorText, Field, Header, Input, Page } from "@/components/ui";

interface ProjectData {
  project: { id: string; name: string; envState: string; envId: string; image: string | null; repoUrl: string | null; repoDir: string | null };
  environment: { state: string; image: string; cpus: number | null; memoryMb: number | null } | null;
  gatewayError: string | null;
}
interface Run { id: string; command: string; exitCode: number | null; source: string; startedAt: string; output: string }
interface Repo { fullName: string; cloneUrl: string; private: boolean }

const tone = (s: string) => (s === "running" ? "green" : s === "error" ? "red" : s === "stopped" ? "amber" : "zinc") as "green" | "red" | "amber" | "zinc";

export default function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const warning = useSearchParams().get("warning");
  const [d, setD] = useState<ProjectData | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [err, setErr] = useState<string | null>(warning);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDestroy, setConfirmDestroy] = useState<"env" | "project" | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [cmd, setCmd] = useState("");
  const [log, setLog] = useState<{ title: string; text: string; live: boolean; exit?: number | null } | null>(null);
  const [cloneUrl, setCloneUrl] = useState("");
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [chatSheet, setChatSheet] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    try {
      setD(await api<ProjectData>(`/api/projects/${id}`));
      setRuns((await api<{ runs: Run[] }>(`/api/projects/${id}/runs`)).runs);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    void load();
    api<{ connected: boolean }>("/api/github")
      .then((g) => (g.connected ? api<{ repos: Repo[] }>("/api/github/repos").then((r) => setRepos(r.repos)) : setRepos(null)))
      .catch(() => setRepos(null));
  }, [load]);

  async function envAction(action: "create" | "start" | "stop" | "destroy") {
    setBusy(action);
    setErr(null);
    try {
      await api(`/api/projects/${id}/environment`, { body: action === "destroy" ? { action, confirm: confirmText } : { action } });
      setConfirmDestroy(null);
      setConfirmText("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function deleteProject() {
    setBusy("delete");
    try {
      await api(`/api/projects/${id}`, { method: "DELETE", body: { confirm: confirmText } });
      router.replace("/projects");
    } catch (e) {
      setErr((e as Error).message);
      setBusy(null);
    }
  }

  async function stream(path: string, body: unknown, title: string) {
    abort.current?.abort();
    const ac = (abort.current = new AbortController());
    setLog({ title, text: "", live: true });
    setErr(null);
    try {
      await postStream(
        path,
        body,
        (event, data) => {
          if (event === "frame") {
            const f = data as ExecFrame;
            if (f.type === "stdout" || f.type === "stderr") setLog((l) => l && { ...l, text: l.text + f.data });
            if (f.type === "exit") setLog((l) => l && { ...l, exit: f.code });
            if (f.type === "error") setLog((l) => l && { ...l, text: l.text + `\n[error] ${f.message}` });
          } else if (event === "error") setErr((data as { error: string }).error);
        },
        ac.signal,
      );
    } catch (e) {
      if (!ac.signal.aborted) setErr((e as Error).message);
    } finally {
      setLog((l) => l && { ...l, live: false });
      void load();
    }
  }

  function runCommand(e: FormEvent) {
    e.preventDefault();
    if (!cmd.trim()) return;
    void stream(`/api/projects/${id}/exec`, { command: cmd }, `$ ${cmd}`);
    setCmd("");
  }

  if (!d) return <Page><Header back="/projects" title="…" /><ErrorText>{err}</ErrorText></Page>;
  const { project } = d;
  const state = project.envState;
  const suggestions = repos?.filter((r) => cloneUrl && r.fullName.toLowerCase().includes(cloneUrl.toLowerCase()) && !cloneUrl.startsWith("https://")).slice(0, 5);

  return (
    <Page>
      <Header back="/projects" title={project.name} right={<Button variant="ghost" className="px-2" onClick={() => setChatSheet(true)}>Chat</Button>} />
      <div className="space-y-3 p-3">
        <ErrorText>{err}</ErrorText>
        {d.gatewayError && <ErrorText>{d.gatewayError}</ErrorText>}

        <Card>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[13px] text-zinc-500">Environment</p>
              <p className="font-mono text-[13px]">rd-{project.envId}</p>
            </div>
            <Badge tone={tone(state)}>{busy && busy !== "delete" ? `${busy}…` : state}</Badge>
          </div>
          {d.environment && d.environment.state !== "missing" && (
            <p className="mt-2 text-[12px] text-zinc-500">
              {d.environment.image} · {d.environment.cpus ?? "?"} CPU · {d.environment.memoryMb ?? "?"} MB
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {state === "missing" || state === "error" ? (
              <Button disabled={!!busy} onClick={() => envAction("create")}>Create environment</Button>
            ) : state === "running" ? (
              <Button variant="subtle" disabled={!!busy} onClick={() => envAction("stop")}>Stop</Button>
            ) : (
              <Button disabled={!!busy} onClick={() => envAction("start")}>Start</Button>
            )}
            {state !== "missing" && (
              <Button variant="subtle" className="text-red-300" disabled={!!busy} onClick={() => setConfirmDestroy("env")}>Destroy…</Button>
            )}
          </div>
        </Card>

        <Card>
          <p className="mb-2 text-[15px] font-semibold">Repository</p>
          {project.repoUrl && <p className="mb-2 break-all text-[13px] text-zinc-400">{project.repoUrl} → /workspace/{project.repoDir}</p>}
          <div className="relative space-y-2">
            <Input
              value={cloneUrl}
              onChange={(e) => setCloneUrl(e.target.value)}
              placeholder={repos ? "Search your GitHub repos or paste https URL" : "https://github.com/owner/repo.git"}
              autoCapitalize="off"
              autoCorrect="off"
            />
            {suggestions && suggestions.length > 0 && (
              <ul className="overflow-hidden rounded-xl border border-white/10 bg-zinc-900">
                {suggestions.map((r) => (
                  <li key={r.fullName}>
                    <button className="w-full px-3 py-2 text-left text-[14px] active:bg-white/5" onClick={() => setCloneUrl(r.cloneUrl)}>
                      {r.fullName} {r.private && <Badge>private</Badge>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <Button
              className="w-full"
              disabled={state !== "running" || !cloneUrl.startsWith("https://") || !!log?.live}
              onClick={() => stream(`/api/projects/${id}/clone`, { url: cloneUrl }, `git clone ${cloneUrl}`)}
            >
              Clone into workspace
            </Button>
          </div>
        </Card>

        <Card>
          <p className="mb-2 text-[15px] font-semibold">Console</p>
          <form onSubmit={runCommand} className="flex gap-2">
            <Input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="npm test" className="font-mono" autoCapitalize="off" autoCorrect="off" disabled={state !== "running"} />
            <Button type="submit" disabled={state !== "running" || !cmd.trim()}>Run</Button>
          </form>
          {log && (
            <div className="mt-3 space-y-1">
              <div className="flex items-center justify-between text-[12px] text-zinc-400">
                <span className="truncate font-mono">{log.title}</span>
                {log.live ? (
                  <button className="text-sky-400" onClick={() => abort.current?.abort()}>Detach</button>
                ) : (
                  log.exit !== undefined && <span>exit {log.exit}</span>
                )}
              </div>
              <CommandLog text={log.text} live={log.live} />
            </div>
          )}
        </Card>

        <Card>
          <p className="mb-2 text-[15px] font-semibold">Command history</p>
          {runs.length === 0 && <p className="text-[13px] text-zinc-500">No commands yet.</p>}
          <ul className="divide-y divide-white/5">
            {runs.map((r) => (
              <li key={r.id} className="py-2">
                <button className="flex w-full items-center gap-2 text-left" onClick={() => setOpenRun(openRun === r.id ? null : r.id)}>
                  <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{r.command}</span>
                  <Badge tone={r.source === "agent" ? "sky" : "zinc"}>{r.source}</Badge>
                  <Badge tone={r.exitCode === 0 ? "green" : r.exitCode === null ? "zinc" : "red"}>{r.exitCode ?? "…"}</Badge>
                  <span className="text-[11px] text-zinc-500">{timeAgo(r.startedAt)}</span>
                </button>
                {openRun === r.id && <CommandLog className="mt-2" text={r.output} />}
              </li>
            ))}
          </ul>
        </Card>

        <button className="min-h-11 w-full rounded-xl text-[15px] font-medium text-red-400 active:bg-white/5" onClick={() => setConfirmDestroy("project")}>Delete project…</button>
      </div>

      {confirmDestroy && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={() => setConfirmDestroy(null)}>
          <div className="w-full space-y-3 rounded-t-3xl bg-zinc-900 p-5 pb-[calc(env(safe-area-inset-bottom)+20px)]" onClick={(e) => e.stopPropagation()}>
            <p className="text-lg font-semibold text-red-300">{confirmDestroy === "env" ? "Destroy environment?" : "Delete project?"}</p>
            <p className="text-[14px] text-zinc-400">
              This permanently deletes the container and the /workspace volume, including uncommitted and unpushed work.
              {confirmDestroy === "project" && " Chats remain but lose their environment."}
            </p>
            <Field label={`Type "${project.name}" to confirm`}>
              <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoCapitalize="off" autoCorrect="off" />
            </Field>
            <div className="flex gap-2">
              <Button variant="subtle" className="flex-1" onClick={() => setConfirmDestroy(null)}>Cancel</Button>
              <Button
                variant="danger"
                className="flex-1"
                disabled={confirmText !== project.name || !!busy}
                onClick={() => (confirmDestroy === "env" ? envAction("destroy") : deleteProject())}
              >
                {confirmDestroy === "env" ? "Destroy" : "Delete"}
              </Button>
            </div>
          </div>
        </div>
      )}
      {chatSheet && <NewChatSheet projectId={id} onClose={() => setChatSheet(false)} onCreated={(t) => router.push(`/chat/${t}`)} />}
    </Page>
  );
}
