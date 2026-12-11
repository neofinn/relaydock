"use client";
import Link from "next/link";
import { use, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { RunEvent, ThreadStatus, TimelineItem, ToolCallView } from "@/lib/events";
import { api } from "@/lib/client/api";
import { Markdown } from "@/components/Markdown";
import { ToolCard } from "@/components/ToolCard";
import { Badge, ErrorText, Header, cx } from "@/components/ui";

interface ThreadData {
  thread: { id: string; title: string; status: ThreadStatus; lastError: string | null };
  provider: { label: string; model: string } | null;
  project: { id: string; name: string; envState: string } | null;
  timeline: TimelineItem[];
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

  const pendingCount = items.filter((i) => i.kind === "tool" && i.call.status === "pending_approval").length;

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    setNotices([]);
    try {
      await api(`/api/threads/${id}/messages`, { body: { text } });
      setInput("");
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
        back="/"
        title={
          <span className="flex flex-col leading-tight">
            <span className="truncate">{data?.thread.title ?? "…"}</span>
            <span className="truncate text-[11px] font-normal text-zinc-500">
              {data?.provider ? `${data.provider.label} · ${data.provider.model}` : ""}
              {data?.project ? ` · ${data.project.name}` : ""}
            </span>
          </span>
        }
        right={
          data?.project ? (
            <Link href={`/projects/${data.project.id}`} className="rounded-full bg-white/10 px-3 py-1 text-[12px] text-zinc-300">Env</Link>
          ) : null
        }
      />

      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-2xl space-y-3 px-3 py-4">
          {items.length === 0 && !liveText && (
            <p className="py-16 text-center text-[14px] text-zinc-500">
              {data?.project ? `Ask anything about ${data.project.name}. Writes and commands will ask for your approval.` : "Ask anything."}
            </p>
          )}
          {items.map((it) => {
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
            if (it.kind === "tool") return <ToolCard key={it.id} call={it.call} liveOutput={liveOutput[it.call.id]} />;
            return <p key={it.id} className="text-center text-[12px] text-zinc-500">{it.text}</p>;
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
          {status === "error" && error && <ErrorText>{error}</ErrorText>}
          <div ref={bottom} />
        </div>
      </div>

      <form onSubmit={send} className="border-t border-white/5 bg-zinc-950/95 px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+8px)] backdrop-blur-xl">
        {pendingCount > 0 && (
          <div className="mb-2 flex items-center justify-center gap-2">
            <Badge tone="amber">{pendingCount} action{pendingCount > 1 ? "s" : ""} waiting for approval</Badge>
          </div>
        )}
        <div className="mx-auto flex max-w-2xl items-end gap-2">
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
            placeholder={pendingCount ? "Reply instead (denies pending actions)…" : "Message"}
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
              disabled={!input.trim() || sending}
              className={cx("flex h-11 w-11 items-center justify-center rounded-full", input.trim() ? "bg-sky-500" : "bg-white/10")}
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
