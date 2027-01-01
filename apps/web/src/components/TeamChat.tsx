"use client";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { MAX_INLINE_TEXT, TEXT_EXT, shrinkImage } from "./Attach";
import { useProviderModels, type ProviderInfo } from "./ModelSelect";
import { isChatModel } from "@/lib/models";
import type { Effort } from "@/lib/effort";
import { EffortSelect } from "./EffortSelect";
import { api } from "@/lib/client/api";
import { Markdown } from "@/components/Markdown";
import { MediaCard } from "@/components/Artifact";
import { cx, Empty } from "@/components/ui";

interface Msg { role: string; text: string }
/** A photo or text file attached to the next team message. */
interface TeamFile { key: string; name: string; image?: { mediaType: string; data: string; preview: string }; text?: string; error?: string }
const MAX_PHOTOS = 4;

const t = (path: string, init?: { method?: string; body?: unknown }) => api(`/api/team/${path}`, init);

const MEDIA_LINE = /\[media (image|video) ([0-9a-f-]{36})\]/g;

/** A team message: Markdown, with each [media image|video <id>] line shown as the picture or video it names. */
export function TeamText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(MEDIA_LINE)) {
    const before = text.slice(last, m.index).trim();
    if (before) parts.push(<Markdown key={`t${last}`} text={before} />);
    parts.push(<div key={m[2]} className="my-2"><MediaCard id={m[2]!} kind={m[1] as "image" | "video"} /></div>);
    last = m.index! + m[0].length;
  }
  const rest = text.slice(last).trim();
  if (rest || !parts.length) parts.push(<Markdown key="rest" text={rest} />);
  return <>{parts}</>;
}

/**
 * The chat with the team's Manager. With `team`, the chat of that deployed team: its own history, and the Manager
 * hands the work to that team's bots.
 */
export function TeamChat({ onActivity, team = "" }: { onActivity?: () => void; team?: string }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [unanswered, setUnanswered] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [files, setFiles] = useState<TeamFile[]>([]);
  const [brain, setBrain] = useState<{ model: string; effort: Effort | ""; openclaw: boolean } | null>(null);
  const { providers } = useProviderModels();
  const picker = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const wasBusy = useRef(false);

  // The chat lives on the server: the team keeps working when you leave the page or the app, and the chat is read
  // back from the server whenever you come back.
  const sync = useCallback(async () => {
    try {
      const s = (await t(team ? `chat/state?team=${encodeURIComponent(team)}` : "chat/state")) as { messages: Msg[]; working: boolean; unanswered: boolean };
      setMsgs(s.messages);
      setBusy(s.working);
      setUnanswered(s.unanswered);
      setErr(null);
      if (wasBusy.current && !s.working) onActivity?.();
      wasBusy.current = s.working;
    } catch (er) {
      setMsgs((m) => m ?? []);
      setErr((er as Error).message);
    }
  }, [onActivity, team]);

  useEffect(() => {
    void sync();
    const onShow = () => {
      if (document.visibilityState === "visible") void sync();
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [sync]);
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => {
      void sync();
    }, 2500);
    return () => {
      clearInterval(id);
    };
  }, [busy, sync]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs, busy]);

  useEffect(() => {
    const q = team ? `?team=${encodeURIComponent(team)}` : "";
    t(`chat/model${q}`).then((r) => setBrain(r as { model: string; effort: Effort | ""; openclaw: boolean })).catch(() => setBrain(null));
  }, [team]);

  async function chooseBrain(change: { model?: string; effort?: Effort | "" }) {
    const before = brain;
    setBrain((b) => (b ? { ...b, ...change } : b));
    try {
      await t("chat/model", { method: "POST", body: { team, ...change } });
      setErr(null);
    } catch (er) {
      setBrain(before);
      setErr((er as Error).message);
    }
  }

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(e.target.files ?? []);
    e.target.value = "";
    for (const file of chosen) {
      const key = `${file.name}-${file.size}-${Math.random()}`;
      try {
        if (file.type.startsWith("image/")) {
          if (files.filter((f) => f.image).length >= MAX_PHOTOS) throw new Error(`at most ${MAX_PHOTOS} photos per message`);
          const img = await shrinkImage(file);
          setFiles((f) => [...f, { key, name: file.name, image: img }]);
        } else if (file.type.startsWith("text/") || TEXT_EXT.test(file.name)) {
          const body = await file.text();
          if (body.length > MAX_INLINE_TEXT) throw new Error("too long to send (over 200 KB of text)");
          setFiles((f) => [...f, { key, name: file.name, text: body }]);
        } else throw new Error("the team can read photos and text files (txt, md, csv, json, code…)");
      } catch (er) {
        setFiles((f) => [...f, { key, name: file.name, error: (er as Error).message }]);
      }
    }
  }

  async function post(q: string, images: { media_type: string; data: string }[] = []) {
    setBusy(true);
    wasBusy.current = true;
    setUnanswered(false);
    setErr(null);
    try {
      await t("chat/send", { method: "POST", body: { text: q, team, images } });
    } catch (er) {
      setErr((er as Error).message);
    }
    await sync();
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const ready = files.filter((f) => !f.error);
    const typed = text.trim();
    if ((!typed && !ready.length) || busy) return;
    const names = ready.map((f) => `📎 ${f.name}`).join("\n");
    const texts = ready.filter((f) => f.text !== undefined).map((f) => `\n\n--- ${f.name} ---\n${f.text}`).join("");
    const q = [typed || (ready.some((f) => f.image) ? "(see the photo)" : "(see the file)"), names].filter(Boolean).join("\n\n") + texts;
    const images = ready.flatMap((f) => (f.image ? [{ media_type: f.image.mediaType, data: f.image.data }] : []));
    setText("");
    setFiles([]);
    setMsgs((m) => [...(m ?? []), { role: "user", text: q }]);
    await post(q, images);
  }

  function retry() {
    const last = msgs?.[msgs.length - 1];
    if (last?.role === "user") {
      setMsgs((m) => (m ?? []).slice(0, -1));
      void post(last.text);
    }
  }

  const canSend = !busy && (!!text.trim() || files.some((f) => !f.error));

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {msgs && msgs.length === 0 && (
          team ? (
            <Empty title={`${team} team is ready`}>
              Tell the Manager what you need: it hands the work to the {team} team&apos;s bots.
            </Empty>
          ) : (
          <Empty title="Your team is ready">
            Tell the Manager what you need. It hands work to bots on the team and hires new ones when nobody fits. Try
            &ldquo;Have the Scout find 10 dental clinics in Austin and add them to contacts&rdquo; or &ldquo;What&apos;s connected in RelayDock?&rdquo;
          </Empty>
          )
        )}
        <div className="space-y-3">
          {msgs?.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl bg-sky-600 px-3.5 py-2 text-[15px] text-white">{m.text}</div>
            ) : (
              <div key={i} className="text-[15px] text-zinc-100">
                <p className="mb-1 text-[12px] font-medium text-zinc-500">{team ? `Manager · ${team}` : "Manager"}</p>
                <TeamText text={m.text} />
              </div>
            ),
          )}
          {busy && (
            <p className="text-[14px] text-zinc-500">The team is working on it… this can take a minute or two. You can leave this page: the answer will be here when you come back.</p>
          )}
          {unanswered && !busy && (
            <p className="text-[14px] text-amber-300">
              This message didn&apos;t get an answer (the team was interrupted).{" "}
              <button onClick={retry} className="text-sky-400 underline">Send again</button>
            </p>
          )}
          {err && <p className="text-[14px] text-amber-300">⚠️ {err}</p>}
          <div ref={end} />
        </div>
      </div>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-white/5 px-3 pt-2">
          {files.map((f) => (
            <span key={f.key} className={cx("flex items-center gap-1.5 rounded-xl border px-2 py-1 text-[13px]", f.error ? "border-amber-400/40 text-amber-300" : "border-white/10 text-zinc-300")}>
              {f.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={f.image.preview} alt="" className="h-8 w-8 rounded object-cover" />
              ) : (
                <span aria-hidden>📄</span>
              )}
              <span className="max-w-[10rem] truncate">{f.name}</span>
              {f.error && <span className="text-[12px]">: {f.error}</span>}
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((all) => all.filter((x) => x.key !== f.key))} className="px-1 text-zinc-500">×</button>
            </span>
          ))}
        </div>
      )}
      {brain && (
        <BrainSelect value={brain.model} openclaw={brain.openclaw} providers={providers ?? []} disabled={busy} onChange={(model) => void chooseBrain({ model })}>
          {brain.model !== "openclaw" && (
            <EffortSelect value={brain.effort} disabled={busy} onChange={(effort) => void chooseBrain({ effort })} className="rounded-full bg-white/10 px-2.5 py-1 text-zinc-100" />
          )}
        </BrainSelect>
      )}
      <form onSubmit={send} className="flex items-end gap-2 border-t border-white/5 px-3 py-2 pb-[calc(env(safe-area-inset-bottom)+8px)]">
        <input ref={picker} type="file" multiple accept="image/*,text/*,.md,.csv,.tsv,.json,.yaml,.yml,.txt,.log,.py,.js,.ts,.sql" className="hidden" onChange={pick} />
        <button
          type="button"
          aria-label="Attach photo or file"
          onClick={() => picker.current?.click()}
          disabled={busy}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <textarea
          aria-label="Message the Manager"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
              e.preventDefault();
              void send();
            }
          }}
          rows={1}
          placeholder="Message the Manager"
          className="max-h-40 min-h-10 flex-1 resize-none rounded-2xl border border-white/10 bg-white/5 px-3.5 py-2 text-[15px] outline-none focus:border-sky-500/60"
        />
        <button
          aria-label="Send"
          disabled={!canSend}
          className={cx("flex h-10 w-10 items-center justify-center rounded-full", canSend ? "bg-sky-500 text-white" : "bg-white/10 text-zinc-500")}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
        </button>
      </form>
    </>
  );
}

/**
 * Who answers as this chat's Manager: a RelayDock model (the Manager with the whole team) or OpenClaw (the owner's
 * own agent, answering with its own tools). Saved per chat.
 */
function BrainSelect({ value, openclaw, providers, disabled, onChange, children }: { value: string; openclaw: boolean; providers: ProviderInfo[]; disabled?: boolean; onChange: (v: string) => void; children?: ReactNode }) {
  const label =
    value === "openclaw" ? "OpenClaw" : value.startsWith("relaydock:") ? value.slice(value.indexOf("/") + 1) : "Default model";
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-white/5 px-4 pt-2 text-[13px] text-zinc-400">
      <span>Manager:</span>
      <label className="relative inline-flex min-w-0 items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-zinc-100">
        <span className="max-w-[14rem] truncate">{label}</span>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0"><path d="M6 9l6 6 6-6" /></svg>
        <select aria-label="Manager model" disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 w-full opacity-0">
          <option value="">Default model (RelayDock)</option>
          {providers.map((p) => {
            const models = (p.models ?? []).filter(isChatModel);
            const all = [p.model, ...models.filter((m) => m !== p.model).sort((a, b) => a.localeCompare(b))];
            const current = value.startsWith(`relaydock:${p.id}/`) ? value.slice(`relaydock:${p.id}/`.length) : null;
            if (current && !all.includes(current)) all.push(current);
            return (
              <optgroup key={p.id} label={p.label.split(" · ")[0] || p.label}>
                {all.map((m) => <option key={m} value={`relaydock:${p.id}/${m}`}>{m}</option>)}
              </optgroup>
            );
          })}
          <optgroup label="Agent">
            <option value="openclaw" disabled={!openclaw}>{openclaw ? "OpenClaw (its own tools and browser)" : "OpenClaw (connect it in Team → Bots)"}</option>
          </optgroup>
        </select>
      </label>
      {children}
      {value === "openclaw" && <span className="truncate text-[12px] text-zinc-500">answers itself; doesn&apos;t hand work to the bots</span>}
    </div>
  );
}
