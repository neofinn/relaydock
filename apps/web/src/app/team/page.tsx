"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "@/lib/client/api";
import { Markdown } from "@/components/Markdown";
import { MediaCard } from "@/components/Artifact";
import { Badge, Button, cx, Empty, ErrorText, Header } from "@/components/ui";

/**
 * Your personal team of AI bot employees (the team bot packaged with RelayDock). Tell the Manager what you want;
 * it delegates to bots on the team and hires new ones. The team runs on your RelayDock models and can use your
 * RelayDock connections; anything that changes data waits for you in Approvals.
 */

type Tab = "chat" | "bots" | "approvals" | "contacts" | "notes" | "videos";
const TABS: [Tab, string][] = [
  ["chat", "Chat"],
  ["bots", "Bots"],
  ["approvals", "Approvals"],
  ["contacts", "Contacts"],
  ["notes", "Notes"],
  ["videos", "Videos"],
];

interface Msg { role: string; text: string }
interface Bot { name: string; role: string; model: string; tools: string[] }
interface TeamGroup { name: string; description: string; members: string[]; builtin: boolean }
interface Action { id: number; kind: string; payload: Record<string, unknown>; requested_by: string; status: string }
interface Lead { id: number; name: string; company: string; email: string; phone: string; status: string; notes: string }
interface Note { id: number; title: string; body: string; author: string; updated_at: number }
interface Video { id: number; title?: string; caption?: string; aspect?: string; file: string; created_at: number }

const t = (path: string, init?: { method?: string; body?: unknown }) => api(`/api/team/${path}`, init);

const MEDIA_LINE = /\[media (image|video) ([0-9a-f-]{36})\]/g;

/** A team message: Markdown, with each [media image|video <id>] line shown as the picture or video it names. */
function TeamText({ text }: { text: string }) {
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

export default function TeamPage() {
  const [tab, setTab] = useState<Tab>("chat");
  const [pending, setPending] = useState(0);
  const [down, setDown] = useState<string | null>(null);

  const refreshPending = useCallback(() => {
    t("pending")
      .then((r) => {
        setPending((r as Action[]).length);
        setDown(null);
      })
      .catch((e) => setDown((e as Error).message));
  }, []);
  useEffect(() => {
    refreshPending();
  }, [refreshPending, tab]);

  return (
    <div className="flex h-dvh flex-col">
      <Header title="Team" />
      <div className="flex gap-1.5 overflow-x-auto border-b border-white/5 px-3 py-2">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cx("shrink-0 rounded-full px-3 py-1.5 text-[13px]", tab === id ? "bg-white text-zinc-900" : "bg-white/10 text-zinc-300")}
          >
            {label}
            {id === "approvals" && pending > 0 && <span className="ml-1.5 rounded-full bg-amber-400 px-1.5 text-[11px] font-semibold text-zinc-900">{pending}</span>}
          </button>
        ))}
      </div>
      {down ? (
        <div className="px-4 pt-6">
          <ErrorText>{down}</ErrorText>
        </div>
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col">
          {tab === "chat" && <Chat onActivity={refreshPending} />}
          {tab === "bots" && <Bots />}
          {tab === "approvals" && <Approvals onChange={refreshPending} />}
          {tab === "contacts" && <Contacts />}
          {tab === "notes" && <Notes />}
          {tab === "videos" && <Videos />}
        </div>
      )}
    </div>
  );
}

function Scroll({ children }: { children: React.ReactNode }) {
  return <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 pb-[calc(env(safe-area-inset-bottom)+16px)]">{children}</div>;
}

function Chat({ onActivity }: { onActivity: () => void }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [unanswered, setUnanswered] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const wasBusy = useRef(false);

  // The chat lives on the server: the team keeps working when you leave the page or the app, and the chat is read
  // back from the server whenever you come back.
  const sync = useCallback(async () => {
    try {
      const s = (await t("chat/state")) as { messages: Msg[]; working: boolean; unanswered: boolean };
      setMsgs(s.messages);
      setBusy(s.working);
      setUnanswered(s.unanswered);
      setErr(null);
      if (wasBusy.current && !s.working) onActivity();
      wasBusy.current = s.working;
    } catch (er) {
      setMsgs((m) => m ?? []);
      setErr((er as Error).message);
    }
  }, [onActivity]);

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

  async function post(q: string) {
    setBusy(true);
    wasBusy.current = true;
    setUnanswered(false);
    setErr(null);
    try {
      await t("chat/send", { method: "POST", body: { text: q } });
    } catch (er) {
      setErr((er as Error).message);
    }
    await sync();
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const q = text.trim();
    if (!q || busy) return;
    setText("");
    setMsgs((m) => [...(m ?? []), { role: "user", text: q }]);
    await post(q);
  }

  function retry() {
    const last = msgs?.[msgs.length - 1];
    if (last?.role === "user") {
      setMsgs((m) => (m ?? []).slice(0, -1));
      void post(last.text);
    }
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {msgs && msgs.length === 0 && (
          <Empty title="Your team is ready">
            Tell the Manager what you need. It hands work to bots on the team and hires new ones when nobody fits. Try
            &ldquo;Have the Scout find 10 dental clinics in Austin and add them to contacts&rdquo; or &ldquo;What&apos;s connected in RelayDock?&rdquo;
          </Empty>
        )}
        <div className="space-y-3">
          {msgs?.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl bg-sky-600 px-3.5 py-2 text-[15px] text-white">{m.text}</div>
            ) : (
              <div key={i} className="text-[15px] text-zinc-100">
                <p className="mb-1 text-[12px] font-medium text-zinc-500">Manager</p>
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
      <form onSubmit={send} className="flex items-end gap-2 border-t border-white/5 px-3 py-2 pb-[calc(env(safe-area-inset-bottom)+8px)]">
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
          disabled={!text.trim() || busy}
          className={cx("flex h-10 w-10 items-center justify-center rounded-full", text.trim() && !busy ? "bg-sky-500 text-white" : "bg-white/10 text-zinc-500")}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
        </button>
      </form>
    </>
  );
}

function Bots() {
  const [bots, setBots] = useState<Bot[] | null>(null);
  const [job, setJob] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    t("team").then((b) => setBots(b as Bot[])).catch((e) => setErr((e as Error).message));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function hire(e: FormEvent) {
    e.preventDefault();
    if (!job.trim()) return;
    setBusy(true);
    setNote(null);
    setErr(null);
    try {
      const { result } = (await t("team/hire", { body: { job_description: job.trim() } })) as { result: string };
      setNote(result);
      setJob("");
      load();
    } catch (er) {
      setErr((er as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Scroll>
      <Scout />
      <form onSubmit={hire} className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
        <p className="text-[14px] font-medium">Hire a bot</p>
        <textarea
          value={job}
          onChange={(e) => setJob(e.target.value)}
          rows={2}
          placeholder="What should it do? e.g. Draft friendly follow-up emails for new contacts"
          className="w-full resize-none rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-[14px] outline-none"
        />
        <div className="flex items-center gap-2">
          <Button disabled={busy || !job.trim()} className="h-9 px-4 text-[14px]">{busy ? "Recruiter and HR at work…" : "Hire"}</Button>
          <p className="text-[12px] text-zinc-500">The Recruiter designs it, the CTO picks its model and tools, HR approves it.</p>
        </div>
        {note && <p className="whitespace-pre-wrap text-[13px] text-zinc-300">{note}</p>}
      </form>
      <ErrorText>{err}</ErrorText>
      <Teams bots={bots ?? []} />
      {bots && bots.length === 0 && <Empty title="No bots hired yet">Hire one above, or ask the Manager in Chat.</Empty>}
      {bots?.map((b) => (
        <div key={b.name} className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-medium">{b.name}</p>
              <p className="text-[13px] text-zinc-400">{b.role}</p>
            </div>
            <button
              onClick={async () => {
                if (!confirm(`Retire ${b.name}?`)) return;
                await t(`team/${encodeURIComponent(b.name)}/fire`, { method: "POST" }).catch((e) => setErr((e as Error).message));
                load();
              }}
              className="rounded-lg px-2 py-1 text-[13px] text-red-400 active:bg-white/5"
            >
              Retire
            </button>
          </div>
          <p className="mt-1.5 text-[12px] text-zinc-500">Model: {b.model.replace(/^relaydock:?/, "") || "your default RelayDock model"}</p>
          {b.tools.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {b.tools.map((x) => <Badge key={x}>{x}</Badge>)}
            </div>
          )}
        </div>
      ))}
    </Scroll>
  );
}

const CORE_STAFF = ["manager", "cto", "recruiter", "hr", "android_dev", "ios_dev", "scribe", "video_producer", "maintenance", "git_hunter", "scout", "market_analyst", "risk_manager", "paper_trader"];

/** Teams: the built-in ones, and the owner's own, with Add team and putting bots on or off a team. */
function Teams({ bots }: { bots: Bot[] }) {
  const [teams, setTeams] = useState<TeamGroup[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    t("teams").then((r) => setTeams(r as TeamGroup[])).catch(() => setTeams([]));
  }, []);
  useEffect(() => {
    load();
  }, [load, bots]);
  const run = async (path: string, body: unknown) => {
    try {
      const { result } = (await t(path, { body })) as { result: string };
      setMsg(result);
    } catch (e) {
      setMsg((e as Error).message);
    }
    load();
  };
  const everyone = [...CORE_STAFF, ...bots.map((b) => b.name)];

  return (
    <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-[14px] font-medium">Teams</p>
        <button onClick={() => setAdding((v) => !v)} className="rounded-lg bg-white/10 px-2.5 py-1 text-[13px] active:bg-white/20">
          {adding ? "Cancel" : "+ Add team"}
        </button>
      </div>
      {adding && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            await run("teams", { name: name.trim(), description: desc.trim() });
            setName("");
            setDesc("");
            setAdding(false);
          }}
          className="space-y-2"
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Team name, e.g. Sales" aria-label="Team name" maxLength={32}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-[14px] outline-none" />
          <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What it's for (optional)" aria-label="Team purpose" maxLength={200}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-[14px] outline-none" />
          <Button disabled={!name.trim()} className="h-9 px-4 text-[14px]">Create team</Button>
        </form>
      )}
      {msg && <p className="text-[13px] text-zinc-300">{msg}</p>}
      {teams && [...teams.filter((g) => !g.builtin), ...teams.filter((g) => g.builtin)].map((g) => (
        <div key={g.name} className="rounded-xl bg-black/20 p-2.5">
          <div className="flex items-center gap-2">
            <p className="flex-1 text-[14px] font-medium">
              {g.name}
              {g.builtin && <span className="ml-1.5 text-[11px] font-normal text-zinc-500">built-in</span>}
            </p>
            {!g.builtin && (
              <button
                onClick={() => confirm(`Delete the ${g.name} team? Its bots stay on staff.`) && void run("teams/delete", { name: g.name })}
                className="text-[12px] text-red-400"
              >
                Delete
              </button>
            )}
          </div>
          {g.description && <p className="text-[12px] text-zinc-500">{g.description}</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {g.members.length === 0 && <span className="text-[12px] text-zinc-500">No bots yet</span>}
            {g.members.map((m) =>
              g.builtin ? (
                <Badge key={m}>{m}</Badge>
              ) : (
                <button key={m} onClick={() => void run("teams/members/remove", { team: g.name, bot: m })} aria-label={`Remove ${m} from ${g.name}`}
                  className="rounded-full bg-white/10 px-2 py-0.5 text-[12px] text-zinc-200">
                  {m} ×
                </button>
              ),
            )}
            {!g.builtin && (
              <select
                value=""
                aria-label={`Add a bot to ${g.name}`}
                onChange={(e) => e.target.value && void run("teams/members", { team: g.name, bot: e.target.value })}
                className="rounded-full bg-sky-600/20 px-2 py-0.5 text-[12px] text-sky-300 outline-none"
              >
                <option value="">+ Add bot</option>
                {everyone.filter((b) => !g.members.includes(b)).map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

interface ClawStatus { connected: boolean; url: string; agent: string; token_hint: string }

/** The Scout (core staff) researches the live web with the owner's OpenClaw agent: connect it here. */
function Scout() {
  const [st, setSt] = useState<ClawStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [agent, setAgent] = useState("main");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => {
    t("openclaw")
      .then((r) => {
        const s = r as ClawStatus;
        setSt(s);
        setUrl(s.url);
        setAgent(s.agent || "main");
      })
      .catch(() => setSt(null));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy("save");
    setMsg(null);
    try {
      await t("connections", {
        method: "PUT",
        body: { openclaw_url: url.trim(), openclaw_agent: agent.trim() || "main", ...(token.trim() ? { openclaw_token: token.trim() } : {}) },
      });
      setToken("");
      setEditing(false);
      load();
      await test();
    } catch (er) {
      setMsg({ ok: false, text: (er as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("test");
    setMsg(null);
    try {
      const r = (await t("openclaw/test", { method: "POST" })) as { ok: boolean; error?: string };
      setMsg(r.ok ? { ok: true, text: "OpenClaw answered: the Scout can browse." } : { ok: false, text: r.error ?? "OpenClaw didn't answer." });
    } catch (er) {
      setMsg({ ok: false, text: (er as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    if (!confirm("Disconnect OpenClaw? The Scout keeps working with web search only.")) return;
    await t("connections", { method: "PUT", body: { openclaw_url: null, openclaw_token: null } }).catch(() => {});
    setMsg(null);
    load();
  }

  const connected = !!st?.connected;
  return (
    <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-medium">Scout</p>
          <p className="text-[13px] text-zinc-400">Researches the live web for the team: prospects, competitors, prices, news and listings.</p>
        </div>
        <Badge tone={connected ? "green" : "zinc"}>{connected ? "OpenClaw on" : "web search only"}</Badge>
      </div>
      {connected && !editing && (
        <>
          <p className="break-all text-[12px] text-zinc-500">
            OpenClaw at {st!.url} · agent {st!.agent || "main"} · token {st!.token_hint}
          </p>
          <div className="flex gap-3 text-[13px]">
            <button onClick={() => void test()} disabled={!!busy} className="text-sky-400">{busy === "test" ? "Testing…" : "Test"}</button>
            <button onClick={() => setEditing(true)} className="text-sky-400">Change</button>
            <button onClick={() => void disconnect()} className="text-red-400">Disconnect</button>
          </div>
        </>
      )}
      {!connected && !editing && (
        <Button variant="subtle" onClick={() => setEditing(true)} className="h-9 px-4 text-[14px]">Connect OpenClaw</Button>
      )}
      {editing && (
        <form onSubmit={save} className="space-y-2">
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-openclaw.example.ts.net" required
            className="h-10 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-[14px] outline-none" />
          <input value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off"
            placeholder={connected ? "Gateway token (leave empty to keep it)" : "Gateway token"} required={!connected}
            className="h-10 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-[14px] outline-none" />
          <input value={agent} onChange={(e) => setAgent(e.target.value)} placeholder="Agent id (main)"
            className="h-10 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-[14px] outline-none" />
          <div className="flex gap-2">
            <Button disabled={!!busy} className="h-9 px-4 text-[14px]">{busy === "save" ? "Saving…" : busy === "test" ? "Testing…" : "Save and test"}</Button>
            <Button type="button" variant="subtle" onClick={() => setEditing(false)} className="h-9 px-4 text-[14px]">Cancel</Button>
          </div>
          <details className="text-[12.5px] text-zinc-400">
            <summary className="cursor-pointer text-sky-400">How to set up OpenClaw</summary>
            <ol className="mt-1.5 list-decimal space-y-1 break-words pl-5 [&_code]:break-all">
              <li>Install OpenClaw on your computer or a server and run <code>openclaw onboard --install-daemon</code>.</li>
              <li>Turn on its HTTP endpoint and set a token: <code>openclaw config set gateway.http.endpoints.chatCompletions.enabled true</code> and <code>openclaw config set gateway.auth.token &lt;a long random token&gt;</code>.</li>
              <li>Give it an https address this server can reach, for example with Tailscale Funnel: <code>tailscale funnel 18789</code>. Private addresses (192.168…, 10…, localhost) are refused.</li>
              <li>Paste the address and token here. The Scout only reads: no logins, purchases, posts or messages.</li>
            </ol>
          </details>
        </form>
      )}
      {msg && <p className={cx("text-[13px]", msg.ok ? "text-emerald-300" : "text-amber-300")}>{msg.text}</p>}
    </div>
  );
}

function describeAction(a: Action) {
  const p = a.payload;
  if (a.kind === "email") return { title: `Email to ${p.to}`, body: `${p.subject}\n\n${p.body}` };
  if (a.kind === "sms") return { title: `Text to ${p.to}`, body: String(p.body ?? "") };
  if (a.kind === "relaydock") return { title: String(p.summary ?? p.tool), body: `${p.tool} ${JSON.stringify(p.input, null, 2)}` };
  return { title: a.kind, body: JSON.stringify(p, null, 2) };
}

function Approvals({ onChange }: { onChange: () => void }) {
  const [items, setItems] = useState<Action[] | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    t("pending").then((r) => setItems(r as Action[])).catch((e) => setErr((e as Error).message));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function act(id: number, what: "approve" | "reject") {
    setErr(null);
    try {
      const { result: r } = (await t(`pending/${id}/${what}`, { method: "POST" })) as { result: string };
      setResult(r);
    } catch (e) {
      setErr((e as Error).message);
    }
    load();
    onChange();
  }

  return (
    <Scroll>
      <p className="text-[13px] text-zinc-500">Emails, texts and changes through your RelayDock connections wait here until you approve them.</p>
      {result && <div className="rounded-xl bg-white/5 px-3 py-2 text-[13px] text-zinc-300"><TeamText text={result} /></div>}
      <ErrorText>{err}</ErrorText>
      {items && items.length === 0 && <Empty title="Nothing waiting" />}
      {items?.map((a) => {
        const d = describeAction(a);
        return (
          <div key={a.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            <p className="text-[15px] font-medium">{d.title}</p>
            <p className="text-[12px] text-zinc-500">#{a.id} · asked by {a.requested_by}</p>
            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-xl bg-black/30 p-2.5 text-[12.5px] text-zinc-300">{d.body}</pre>
            <div className="mt-2 flex gap-2">
              <Button onClick={() => void act(a.id, "approve")} className="h-9 px-4 text-[14px]">Approve</Button>
              <Button variant="subtle" onClick={() => void act(a.id, "reject")} className="h-9 px-4 text-[14px]">Reject</Button>
            </div>
          </div>
        );
      })}
    </Scroll>
  );
}

function Contacts() {
  const [q, setQ] = useState("");
  const [leads, setLeads] = useState<Lead[] | null>(null);
  useEffect(() => {
    const h = setTimeout(() => {
      t(`leads?q=${encodeURIComponent(q)}`).then((r) => setLeads(r as Lead[])).catch(() => setLeads([]));
    }, 250);
    return () => clearTimeout(h);
  }, [q]);
  return (
    <Scroll>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search contacts"
        className="h-10 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-[15px] outline-none"
      />
      {leads && leads.length === 0 && <Empty title="No contacts yet">Bots add the people and companies they find here.</Empty>}
      {leads?.map((l) => (
        <div key={l.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-[15px] font-medium">{l.name}</p>
            <Badge tone={l.status === "won" ? "green" : l.status === "lost" ? "red" : "zinc"}>{l.status}</Badge>
          </div>
          {l.company && <p className="text-[13px] text-zinc-400">{l.company}</p>}
          <p className="break-all text-[13px] text-zinc-400">{[l.email, l.phone].filter(Boolean).join(" · ")}</p>
          {l.notes && <p className="mt-1 whitespace-pre-wrap text-[13px] text-zinc-500">{l.notes}</p>}
        </div>
      ))}
    </Scroll>
  );
}

function Notes() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const load = useCallback(() => {
    t("notes").then((r) => setNotes(r as Note[])).catch(() => setNotes([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  return (
    <Scroll>
      {notes && notes.length === 0 && <Empty title="No notes yet">Ask the Manager for minutes, a summary or a brief, and the Scribe writes it here.</Empty>}
      {notes?.map((n) => (
        <div key={n.id} className="rounded-2xl border border-white/10 bg-white/[0.03]">
          <button onClick={() => setOpen(open === n.id ? null : n.id)} className="flex w-full items-center gap-2 p-3 text-left">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-medium">{n.title}</p>
              <p className="text-[12px] text-zinc-500">by {n.author} · {new Date(n.updated_at * 1000).toLocaleString()}</p>
            </div>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={cx("text-zinc-500 transition-transform", open === n.id && "rotate-180")}><path d="M6 9l6 6 6-6" /></svg>
          </button>
          {open === n.id && (
            <div className="border-t border-white/5 px-3 pb-3 pt-2 text-[14px]">
              <Markdown text={n.body} />
              <div className="mt-2 flex gap-3 text-[13px]">
                <button
                  onClick={() => {
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(new Blob([n.body], { type: "text/markdown" }));
                    a.download = `${n.title.replace(/[^\w -]+/g, "").slice(0, 60) || "note"}.md`;
                    a.click();
                  }}
                  className="text-sky-400"
                >
                  Download
                </button>
                <button
                  onClick={async () => {
                    if (!confirm("Delete this note?")) return;
                    await t(`notes/${n.id}`, { method: "DELETE" }).catch(() => {});
                    load();
                  }}
                  className="text-red-400"
                >
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </Scroll>
  );
}

function Videos() {
  const [videos, setVideos] = useState<Video[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    t("videos").then((r) => setVideos(r as Video[])).catch(() => setVideos([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  return (
    <Scroll>
      <ErrorText>{err}</ErrorText>
      {videos && videos.length === 0 && <Empty title="No videos yet">Ask the Manager for a short promo or announcement, and the Video Producer makes it here.</Empty>}
      {videos?.map((v) => (
        <div key={v.id} className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <p className="text-[15px] font-medium">{v.title || `Video #${v.id}`}</p>
          {v.file ? (
            <video src={`/api/team/videos/${v.id}.mp4`} controls playsInline className="w-full rounded-xl bg-black" />
          ) : (
            <Button
              variant="subtle"
              disabled={busy === v.id}
              onClick={async () => {
                setBusy(v.id);
                setErr(null);
                await t(`videos/${v.id}/render`, { method: "POST" }).catch((e) => setErr((e as Error).message));
                setBusy(null);
                load();
              }}
              className="h-9 px-4 text-[14px]"
            >
              {busy === v.id ? "Rendering…" : "Render MP4"}
            </Button>
          )}
          {v.caption && <p className="whitespace-pre-wrap text-[13px] text-zinc-400">{v.caption}</p>}
        </div>
      ))}
    </Scroll>
  );
}
