"use client";
import Link from "next/link";
import { use, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { QueuedView, RunEvent, ThreadStatus, TimelineItem, ToolCallView } from "@/lib/events";
import { api } from "@/lib/client/api";
import { Markdown } from "@/components/Markdown";
import { ToolGroup } from "@/components/ToolGroup";
import { Badge, ErrorText, Header, cx } from "@/components/ui";
import { NewChatButton } from "@/components/Drawer";
import { AttachmentChips, PlusMenu, SecretBanner, useAttachments, useSecretsIn } from "@/components/Attach";
import { ModelSelect, useProviderModels } from "@/components/ModelSelect";
import { EffortSelect } from "@/components/EffortSelect";
import type { Effort } from "@/lib/effort";

interface ThreadData {
  thread: { id: string; title: string; status: ThreadStatus; lastError: string | null; effort?: Effort | null };
  provider: { id: string; label: string; model: string } | null;
  project: { id: string; name: string; envState: string } | null;
  gatewayId: string | null;
  timeline: TimelineItem[];
  queue: QueuedView[];
}

/**
 * The chat's model, as a tap-to-change picker listing every model of every connected API. Switching keeps the whole
 * conversation: the next message (or Continue) goes on with the new model where the chat left off.
 */
function ModelPicker({ threadId, current, disabled, onChanged }: { threadId: string; current: ThreadData["provider"]; disabled: boolean; onChanged: (err?: string) => void }) {
  const { providers } = useProviderModels();
  return (
    <ModelSelect
      providers={providers ?? []}
      value={current ? { providerId: current.id, model: current.model } : null}
      disabled={disabled}
      placeholder={current ? current.model : "Model removed: pick one"}
      className={current ? "text-zinc-500" : "text-amber-400"}
      onChange={async (c) => {
        try {
          await api(`/api/threads/${threadId}`, { method: "PATCH", body: { providerConfigId: c.providerId, model: c.model } });
          onChanged();
        } catch (err) {
          onChanged((err as Error).message);
        }
      }}
    />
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
  /** Messages sent while the chat was busy, waiting their turn. */
  const [queue, setQueue] = useState<QueuedView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [liveText, setLiveText] = useState("");
  const [liveThinking, setLiveThinking] = useState("");
  const [preparing, setPreparing] = useState<string[]>([]);
  const [liveCalls, setLiveCalls] = useState<Record<string, ToolCallView>>({});
  const [liveOutput, setLiveOutput] = useState<Record<string, string>>({});
  const [notices, setNotices] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const attach = useAttachments({ projectId: data?.project?.id, gatewayId: data?.gatewayId });
  const secrets = useSecretsIn(input);
  const [keepSecrets, setKeepSecrets] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const turn = useRef(0);

  const refresh = useCallback(async () => {
    const t = turn.current;
    const d = await api<ThreadData>(`/api/threads/${id}`);
    setData(d);
    setStatus(d.thread.status);
    setQueue(d.queue ?? []);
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
        case "queue":
          setQueue(ev.items);
          break;
      }
    };
    for (const t of ["turn_start", "text_delta", "thinking_delta", "tool_input_start", "message_saved", "tool_call", "command_output", "status", "notice", "queue"]) {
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

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (attach.busy || sending) return;
    const { text, images } = attach.build(input.trim());
    if (!text && !images.length) return;
    await sendText(text, { images, fromInput: true });
  }

  async function sendText(text: string, opts: { images?: Array<{ mediaType: string; data: string }>; fromInput?: boolean } = {}) {
    if ((!text && !opts.images?.length) || sending) return;
    setSending(true);
    setNotices([]);
    try {
      const r = await api<{ queued?: boolean; secretsSaved?: Array<{ name: string }> }>(`/api/threads/${id}/messages`, {
        body: { text, images: opts.images?.length ? opts.images : undefined, keepSecrets: opts.fromInput && keepSecrets ? true : undefined },
      });
      if (r.secretsSaved?.length)
        setNotices([`🔒 Saved privately as ${r.secretsSaved.map((x) => `$${x.name}`).join(", ")} (Settings → Keys & secrets). The AI only sees the name.`]);
      if (opts.fromInput) {
        setInput("");
        attach.clear();
        setKeepSecrets(false);
      }
      if (!r.queued) setStatus("running");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  async function stop() {
    const r = await api<{ unqueued?: string[] }>(`/api/threads/${id}/cancel`, { body: {} }).catch(() => null);
    // Waiting messages come back into the box, to edit or send again.
    if (r?.unqueued?.length) setInput((t) => [...r.unqueued!, t].filter((x) => x.trim()).join("\n\n"));
    setQueue([]);
  }

  async function unqueue(q: QueuedView, edit: boolean) {
    try {
      const r = await api<{ text: string }>(`/api/threads/${id}/queue/${q.id}`, { method: "DELETE" });
      setQueue((list) => list.filter((x) => x.id !== q.id));
      if (edit) setInput((t) => [r.text, t].filter((x) => x.trim()).join("\n\n"));
    } catch (e) {
      setError((e as Error).message);
    }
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
              {data && (
                <EffortSelect
                  value={data.thread.effort ?? ""}
                  disabled={status === "running"}
                  className="shrink-0 text-zinc-500"
                  onChange={async (e) => {
                    try {
                      await api(`/api/threads/${id}`, { method: "PATCH", body: { effort: e || null } });
                      void refresh();
                    } catch (err) {
                      setError((err as Error).message);
                    }
                  }}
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
                  ? "Ask the technician to check or fix the server, or send it a repo link or a video (+) with skills to install for every project."
                  : "Ask anything."}
            </p>
          )}
          {blocks.map((it) => {
            if (it.kind === "tools")
              return (
                <ToolGroup
                  key={it.id}
                  calls={it.calls}
                  liveOutput={liveOutput}
                  projectId={data?.project?.id}
                  onSecretSaved={(name) => void sendText(`I saved $${name}. Go ahead.`)}
                />
              );
            if (it.kind === "user")
              return (
                <div key={it.id} className="flex flex-col items-end gap-1">
                  {it.images && it.images.length > 0 && (
                    <div className="flex max-w-[85%] flex-wrap justify-end gap-1">
                      {it.images.map((src, i) => (
                        <a key={i} href={src} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={src} alt="Attached photo" className="max-h-48 max-w-[60vw] rounded-2xl object-cover" />
                        </a>
                      ))}
                    </div>
                  )}
                  {(() => {
                    // The note for the AI about keys saved from this message shows as a small lock line instead.
                    const m = /\n*\(Saved privately as secrets? ([^:]+): available as environment variables[^)]*\)$/.exec(it.text);
                    const text = m ? it.text.slice(0, m.index) : it.text;
                    return (
                      <>
                        {text && text !== "(see the attached image)" && (
                          <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-sky-600 px-3.5 py-2 text-[15px]">{text}</div>
                        )}
                        {m && <p className="text-[11px] text-zinc-500">🔒 Saved privately: {m[1]}</p>}
                      </>
                    );
                  })()}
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
        {queue.length > 0 && (
          <ul aria-label="Waiting to send" className="mx-auto mb-2 max-w-2xl space-y-1">
            {queue.map((q, i) => (
              <li key={q.id} className="flex items-center gap-2 rounded-xl bg-white/5 px-3 py-1.5 text-[13px]">
                <span className="shrink-0 text-[11px] text-zinc-500">{i === 0 ? "Next" : `#${i + 1}`}</span>
                <span className="min-w-0 flex-1 truncate text-zinc-300">
                  {q.images > 0 && "📎 "}
                  {q.text}
                </span>
                <button type="button" onClick={() => void unqueue(q, true)} className="shrink-0 text-[12px] text-sky-400" aria-label={`Edit queued: ${q.text.slice(0, 40)}`}>
                  Edit
                </button>
                <button type="button" onClick={() => void unqueue(q, false)} className="shrink-0 px-1 text-zinc-500" aria-label={`Remove queued: ${q.text.slice(0, 40)}`}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mx-auto max-w-2xl">
          <AttachmentChips items={attach.items} onRemove={attach.remove} />
          <SecretBanner
            text={input}
            found={secrets}
            keep={keepSecrets}
            onKeep={setKeepSecrets}
            onConnected={(key) => setInput((t) => t.split(key).join("").trim())}
          />
        </div>
        <div className="mx-auto flex max-w-2xl items-end gap-2">
          <PlusMenu
            onFiles={attach.add}
            filesHint={data?.project ? "Into the project's workspace" : data?.gatewayId ? "Uploaded to the server" : "Text files; others need a project"}
          />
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
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                attach.add(files);
              }
            }}
            aria-label="Message"
            placeholder={running ? "Send a follow-up…" : pendingCount ? "Reply instead (denies pending actions)…" : data?.gatewayId ? "Message, a repo link, or attach a video" : "Message"}
            className="max-h-40 min-h-11 flex-1 resize-none rounded-2xl border border-white/10 bg-white/5 px-4 py-2.5 text-[16px] leading-snug placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
            style={{ fieldSizing: "content" } as React.CSSProperties}
          />
          {running && (
            <button type="button" onClick={stop} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15" aria-label="Stop">
              <span className="h-3.5 w-3.5 rounded-sm bg-white" />
            </button>
          )}
          {(!running || input.trim() || attach.ready.length > 0) && (
            <button
              type="submit"
              disabled={(!input.trim() && !attach.ready.length) || sending || attach.busy}
              className={cx("flex h-11 w-11 shrink-0 items-center justify-center rounded-full", (input.trim() || attach.ready.length) && !attach.busy ? "bg-sky-500" : "bg-white/10")}
              aria-label={running ? "Send next" : "Send"}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
