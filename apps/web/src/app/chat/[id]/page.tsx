"use client";
import Link from "next/link";
import { use, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { RunEvent, ThreadStatus, TimelineItem, ToolCallView } from "@/lib/events";
import { api } from "@/lib/client/api";
import { Markdown } from "@/components/Markdown";
import { ToolGroup } from "@/components/ToolGroup";
import { Badge, ErrorText, Header, cx } from "@/components/ui";
import { NewChatButton } from "@/components/Drawer";
import { formatBytes, uploadToServer } from "@/lib/client/upload";

/** A file attached in the technician chat: uploading to the server, then its path there. */
interface Attachment { key: string; name: string; type: string; size: number; sent: number; path?: string; error?: string }

interface ThreadData {
  thread: { id: string; title: string; status: ThreadStatus; lastError: string | null };
  provider: { id: string; label: string; model: string } | null;
  project: { id: string; name: string; envState: string } | null;
  gatewayId: string | null;
  timeline: TimelineItem[];
}

interface ProviderOption { id: string; label: string; model: string; isDefault: boolean }

/**
 * The chat's model, as a tap-to-change picker. Switching keeps the whole conversation: the next message (or Continue)
 * goes on with the new model where the chat left off.
 */
function ModelPicker({ threadId, current, disabled, onChanged }: { threadId: string; current: ThreadData["provider"]; disabled: boolean; onChanged: (err?: string) => void }) {
  const [options, setOptions] = useState<ProviderOption[]>([]);
  // Loaded on open and again on each tap, so a model just added in Settings is there.
  const load = useCallback(() => {
    api<{ providers: ProviderOption[] }>("/api/providers").then((r) => setOptions(r.providers)).catch(() => {});
  }, []);
  useEffect(load, [load]);
  const label = current ? current.model : "Model removed: pick one";
  return (
    <label className={cx("relative inline-flex max-w-full items-center gap-0.5", current ? "text-zinc-500" : "text-amber-400")}>
      <span className="truncate">{label}</span>
      {options.length > 0 && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="shrink-0"><path d="M6 9l6 6 6-6" /></svg>}
      {options.length > 0 && (
        <select
          aria-label="Model for this chat"
          disabled={disabled}
          onFocus={load}
          onPointerDown={load}
          value={current?.id ?? ""}
          onChange={async (e) => {
            try {
              await api(`/api/threads/${threadId}`, { method: "PATCH", body: { providerConfigId: e.target.value } });
              onChanged();
            } catch (err) {
              onChanged((err as Error).message);
            }
          }}
          className="absolute inset-0 opacity-0"
        >
          {!current && <option value="">Pick a model</option>}
          {options.map((p) => <option key={p.id} value={p.id}>{p.label} · {p.model}</option>)}
        </select>
      )}
    </label>
  );
}

function Thinking({ text, live }: { text: string; live?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!text && !live) return null;
  return (
    <button onClick={() => setOpen((o) => !o)} className="block w-full text-left">
      <span className="text-[12px] text-zinc-500">{live && !text ? "Thinking…" : open ? "▾ Reasoning" : "▸ Reasoning"}</span>
      {open && text && <p className="mt-1 whitespace-pre-wrap border-l-2 border-white/10 pl-3 text-[13px] text-zinc-500">{text}</p>}
    </button>
  );
}

export default function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<ThreadData | null>(null);
  const [status, setStatus] = useState<ThreadStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [liveText, setLiveText] = useState("");
  const [liveThinking, setLiveThinking] = useState("");
  const [preparing, setPreparing] = useState<string[]>([]);
  const [liveCalls, setLiveCalls] = useState<Record<string, ToolCallView>>({});
  const [liveOutput, setLiveOutput] = useState<Record<string, string>>({});
  const [notices, setNotices] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploads = useRef(Promise.resolve());
  const bottom = useRef<HTMLDivElement>(null);
  const turn = useRef(0);

  const refresh = useCallback(async () => {
    const t = turn.current;
    const d = await api<ThreadData>(`/api/threads/${id}`);
    setData(d);
    setStatus(d.thread.status);
    setError(d.thread.lastError);
    // Only drop the streamed text if no newer turn started while we were fetching.
    if (t === turn.current) {
      setLiveText("");
      setLiveThinking("");
      setPreparing([]);
    }
  }, [id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Live events. EventSource reconnects automatically (e.g. after iOS backgrounds the app).
  useEffect(() => {
    const es = new EventSource(`/api/threads/${id}/events`);
    const on = (e: MessageEvent) => {
      const ev = JSON.parse(e.data) as RunEvent;
      switch (ev.type) {
        case "turn_start":
          turn.current++;
          setLiveText("");
          setLiveThinking("");
          setPreparing([]);
          break;
        case "text_delta":
          setLiveText((t) => t + ev.text);
          break;
        case "thinking_delta":
          setLiveThinking((t) => t + ev.text);
          break;
        case "tool_input_start":
          setPreparing((p) => (p.includes(ev.name) ? p : [...p, ev.name]));
          break;
        case "message_saved":
          void refresh();
          break;
        case "tool_call":
          setLiveCalls((c) => ({ ...c, [ev.call.id]: ev.call }));
          break;
        case "command_output":
          setLiveOutput((o) => ({ ...o, [ev.toolCallId]: (o[ev.toolCallId] ?? "") + ev.data }));
          break;
        case "status":
          setStatus(ev.status);
          setError(ev.error ?? null);
          if (ev.status !== "running") void refresh();
          break;
        case "notice":
          setNotices((n) => [...n, ev.text]);
          break;
      }
    };
    for (const t of ["turn_start", "text_delta", "thinking_delta", "tool_input_start", "message_saved", "tool_call", "command_output", "status", "notice"]) {
      es.addEventListener(t, on as EventListener);
    }
    es.onopen = () => void refresh();
    return () => es.close();
  }, [id, refresh]);

  const items = useMemo(() => {
    const seen = new Set<string>();
    const list = (data?.timeline ?? []).map((it) => {
      if (it.kind !== "tool") return it;
      seen.add(it.call.id);
      return { ...it, call: liveCalls[it.call.id] ?? it.call };
    });
    // Tool calls announced live but not yet in the fetched timeline.
    for (const c of Object.values(liveCalls)) if (!seen.has(c.id)) list.push({ kind: "tool", id: c.id, call: c });
    return list;
  }, [data, liveCalls]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [items.length, liveText, status]);

  type Block = TimelineItem | { kind: "tools"; id: string; calls: ToolCallView[] };
  const blocks = useMemo(() => {
    const out: Block[] = [];
    for (const it of items) {
      if (it.kind === "assistant" && !it.text) continue;
      const prev = out[out.length - 1];
      if (it.kind === "tool") {
        if (prev?.kind === "tools") prev.calls.push(it.call);
        else out.push({ kind: "tools", id: it.id, calls: [it.call] });
      } else out.push(it);
    }
    return out;
  }, [items]);

  const pendingCount = items.filter((i) => i.kind === "tool" && i.call.status === "pending_approval").length;

  /** Upload the chosen files to the server one after another (the technician chat only). */
  function attach(files: FileList | null) {
    const gatewayId = data?.gatewayId;
    if (!files?.length || !gatewayId) return;
    for (const file of Array.from(files)) {
      const key = crypto.randomUUID();
      const update = (patch: Partial<Attachment>) => setAttachments((list) => list.map((a) => (a.key === key ? { ...a, ...patch } : a)));
      setAttachments((list) => [...list, { key, name: file.name, type: file.type, size: file.size, sent: 0 }]);
      uploads.current = uploads.current.then(() =>
        uploadToServer(gatewayId, file, (sent) => update({ sent }))
          .then((r) => update({ path: r.path, sent: file.size }))
          .catch((e: Error) => update({ error: e.message })),
      );
    }
  }

  const uploading = attachments.some((a) => !a.path && !a.error);
  const ready = attachments.filter((a) => a.path);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    let text = input.trim();
    if ((!text && !ready.length) || uploading) return;
    if (ready.length)
      text = `${text || "Please look at the attached files."}\n\nAttached (uploaded to the server):\n${ready
        .map((a) => `- ${a.path} (${a.type || "file"}, ${formatBytes(a.size)})`)
        .join("\n")}`;
    await sendText(text, true);
  }

  async function sendText(text: string, fromInput = false) {
    if (!text || sending) return;
    setSending(true);
    setNotices([]);
    try {
      await api(`/api/threads/${id}/messages`, { body: { text } });
      if (fromInput) {
        setInput("");
        setAttachments([]);
      }
      setStatus("running");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  async function stop() {
    await api(`/api/threads/${id}/cancel`, { body: {} }).catch(() => {});
  }

  const running = status === "running";
  return (
    <div className="flex h-dvh flex-col">
      <Header
        back={data?.project ? `/projects/${data.project.id}` : undefined}
        title={
          <span className="flex flex-col leading-tight">
            <span className="truncate">{data?.thread.title ?? "…"}</span>
            <span className="flex min-w-0 items-center gap-1 text-[11px] font-normal text-zinc-500">
              {data?.project && <span className="shrink-0 truncate">{data.project.name} ·</span>}
              {data && (
                <ModelPicker
                  threadId={id}
                  current={data.provider}
                  disabled={status === "running"}
                  onChanged={(err) => (err ? setError(err) : void refresh())}
                />
              )}
            </span>
          </span>
        }
        right={
          <span className="flex items-center gap-1.5">
            {data?.gatewayId && (
              <Link href={`/terminal?gateway=${data.gatewayId}&back=${encodeURIComponent(`/chat/${id}`)}`} className="rounded-full bg-white/10 px-3 py-1 text-[12px] text-zinc-300">Terminal</Link>
            )}
            {data?.project && (
              <Link href={`/terminal?project=${data.project.id}&back=${encodeURIComponent(`/chat/${id}`)}`} className="rounded-full bg-white/10 px-3 py-1 text-[12px] text-zinc-300">Terminal</Link>
            )}
            {data && !data.project && !data.gatewayId && <NewChatButton />}
          </span>
        }
      />

      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-2xl space-y-3 px-3 py-4">
          {items.length === 0 && !liveText && (
            <p className="py-16 text-center text-[14px] text-zinc-500">
              {data?.project
                ? `Ask anything about ${data.project.name}.`
                : data?.gatewayId
                  ? "Ask the technician to check or fix the server, or send it a repo link or a video (📎) with skills to install for every project."
                  : "Ask anything."}
            </p>
          )}
          {blocks.map((it) => {
            if (it.kind === "tools") return <ToolGroup key={it.id} calls={it.calls} liveOutput={liveOutput} projectId={data?.project?.id} />;
            if (it.kind === "user")
              return (
                <div key={it.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-sky-600 px-3.5 py-2 text-[15px]">{it.text}</div>
                </div>
              );
            if (it.kind === "assistant")
              return (
                <div key={it.id} className="space-y-1 px-1">
                  <Thinking text={it.thinking} />
                  {it.text && <Markdown text={it.text} />}
                </div>
              );
            if (it.kind === "notice") return <p key={it.id} className="text-center text-[12px] text-zinc-500">{it.text}</p>;
            return null;
          })}

          {running && (
            <div className="space-y-1 px-1">
              <Thinking text={liveThinking} live={!liveText} />
              {liveText && <Markdown text={liveText} />}
              {preparing.map((n) => (
                <p key={n} className="text-[12px] text-zinc-500">Preparing {n}…</p>
              ))}
              {!liveText && !liveThinking && !preparing.length && <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-zinc-500" />}
            </div>
          )}

          {notices.map((n, i) => (
            <p key={i} className="rounded-lg bg-white/5 px-3 py-2 text-[12px] text-zinc-400">{n}</p>
          ))}
          {status === "error" && error && (
            <div className="space-y-2">
              <ErrorText>{error}</ErrorText>
              <p className="px-1 text-[12px] text-zinc-500">
                Nothing is lost. If the model or its key changed, pick another model at the top, then continue.
              </p>
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendText("Continue where you left off.")}
                className="rounded-full bg-white/10 px-4 py-2 text-[13px] text-zinc-200 active:bg-white/15"
              >
                Continue
              </button>
            </div>
          )}
          <div ref={bottom} />
        </div>
      </div>

      <form onSubmit={send} className="border-t border-white/5 bg-zinc-950/95 px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+8px)] backdrop-blur-xl">
        {pendingCount > 0 && (
          <div className="mb-2 flex items-center justify-center gap-2">
            <Badge tone="amber">{pendingCount} action{pendingCount > 1 ? "s" : ""} waiting for approval</Badge>
          </div>
        )}
        {attachments.length > 0 && (
          <div className="mx-auto mb-2 flex max-w-2xl flex-wrap gap-1.5">
            {attachments.map((a) => (
              <span key={a.key} className={cx("flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-[12px]", a.error ? "bg-red-500/15 text-red-300" : "bg-white/10 text-zinc-300")}>
                <span className="max-w-44 truncate">{a.name}</span>
                <span className="shrink-0 text-zinc-500">
                  {a.error ? "failed" : a.path ? formatBytes(a.size) : `${a.size ? Math.floor((a.sent / a.size) * 100) : 0}%`}
                </span>
                {(a.path || a.error) && (
                  <button type="button" onClick={() => setAttachments((l) => l.filter((x) => x.key !== a.key))} aria-label={`Remove ${a.name}`} className="-mr-1 px-1 text-zinc-400">×</button>
                )}
              </span>
            ))}
            {attachments.find((a) => a.error) && <p className="w-full text-[12px] text-red-300">{attachments.find((a) => a.error)?.error}</p>}
          </div>
        )}
        <div className="mx-auto flex max-w-2xl items-end gap-2">
          {data?.gatewayId && (
            <>
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300"
                aria-label="Attach files (videos, zipped repos...)"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 11.5l-8.6 8.6a5.5 5.5 0 01-7.8-7.8l8.6-8.6a3.7 3.7 0 015.2 5.2l-8.6 8.6a1.8 1.8 0 01-2.6-2.6l7.9-7.9" />
                </svg>
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  attach(e.target.files);
                  e.target.value = "";
                }}
              />
            </>
          )}
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
                e.preventDefault();
                void send();
              }
            }}
            rows={1}
            placeholder={pendingCount ? "Reply instead (denies pending actions)…" : data?.gatewayId ? "Message, a repo link, or attach a video" : "Message"}
            className="max-h-40 min-h-11 flex-1 resize-none rounded-2xl border border-white/10 bg-white/5 px-4 py-2.5 text-[16px] leading-snug placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
            style={{ fieldSizing: "content" } as React.CSSProperties}
          />
          {running ? (
            <button type="button" onClick={stop} className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15" aria-label="Stop">
              <span className="h-3.5 w-3.5 rounded-sm bg-white" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={(!input.trim() && !ready.length) || sending || uploading}
              className={cx("flex h-11 w-11 shrink-0 items-center justify-center rounded-full", (input.trim() || ready.length) && !uploading ? "bg-sky-500" : "bg-white/10")}
              aria-label="Send"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
