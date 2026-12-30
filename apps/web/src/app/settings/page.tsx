"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/client/api";
import { Header, Page } from "@/components/ui";

interface Summary {
  models: string;
  apis: string;
  connectors: string;
  secrets: string;
  memory: string;
  github: string;
  servers: string;
}

const icon = (d: ReactNode, bg: string) => (
  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${bg}`}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>
  </span>
);

const ICONS = {
  models: icon(<><circle cx="12" cy="12" r="3" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M5 19l3-3M16 8l3-3" /></>, "bg-violet-500"),
  apis: icon(<path d="M8 9l-4 3 4 3M16 9l4 3-4 3M14 5l-4 14" />, "bg-sky-500"),
  connectors: icon(<><path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 01-10 0z" /><path d="M12 16v5" /></>, "bg-emerald-500"),
  memory: icon(<><path d="M12 3a6 6 0 00-6 6c0 2.2 1.2 3.6 2.4 4.8.8.8 1.1 1.6 1.1 2.7V18h5v-1.5c0-1.1.3-1.9 1.1-2.7C16.8 12.6 18 11.2 18 9a6 6 0 00-6-6z" /><path d="M10 21h4" /></>, "bg-pink-500"),
  secrets: icon(<><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></>, "bg-amber-500"),
  github: icon(<path d="M9 19c-4 1.5-4-2-6-2.5M15 22v-3.5a3 3 0 00-1-2.5c3 0 6-2 6-5.5a4.5 4.5 0 00-1.2-3.2 4 4 0 00-.1-3.2s-1-.3-3.3 1.2a11 11 0 00-6 0C7.1 2.8 6.1 3.1 6.1 3.1a4 4 0 00-.1 3.2A4.5 4.5 0 004.8 9.5c0 3.5 3 5.5 6 5.5a3 3 0 00-1 2.5V22" />, "bg-zinc-600"),
  servers: icon(<><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01" /></>, "bg-orange-500"),
  people: icon(<><circle cx="9" cy="8" r="3.5" /><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6M16 4.5a3.5 3.5 0 010 7M22 20c0-3-2-5-5-5.7" /></>, "bg-pink-500"),
  account: icon(<><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.5-7 8-7s8 3 8 7" /></>, "bg-slate-500"),
};

function Row({ href, ic, title, detail }: { href: string; ic: ReactNode; title: string; detail?: string }) {
  return (
    <Link href={href} className="flex items-center gap-3 border-b border-white/5 px-3 py-2.5 last:border-b-0 active:bg-white/5">
      {ic}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]">{title}</span>
        {detail && <span className="block truncate text-[12px] text-zinc-500">{detail}</span>}
      </span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0 text-zinc-600"><path d="M9 6l6 6-6 6" /></svg>
    </Link>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h2 className="px-1 text-[13px] font-semibold uppercase tracking-wide text-zinc-500">{title}</h2>
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70">{children}</div>
    </section>
  );
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Settings home: one row per category with a short summary; each opens its own page. */
export default function Settings() {
  const [s, setS] = useState<Partial<Summary>>({});
  const [me, setMe] = useState<{ email: string; isOwner: boolean } | null>(null);

  useEffect(() => {
    api<{ user: { email: string; isOwner: boolean } | null }>("/api/auth/state").then((r) => setMe(r.user)).catch(() => {});
    const set = (k: keyof Summary) => (v: string) => setS((x) => ({ ...x, [k]: v }));
    api<{ providers: Array<{ model: string; isDefault: boolean }> }>("/api/providers")
      .then((r) => set("models")(r.providers.length ? `${count(r.providers.length, "model")} · default ${r.providers.find((p) => p.isDefault)?.model ?? r.providers[0]!.model}` : "None yet: add one to chat"))
      .catch(() => {});
    api<{ apis: Array<{ enabled: boolean }> }>("/api/apis").then((r) => set("apis")(r.apis.length ? count(r.apis.length, "API") : "Connect any HTTP API")).catch(() => {});
    api<{ connectors: Array<{ enabled: boolean }> }>("/api/mcp")
      .then((r) => set("connectors")(r.connectors.length ? `${r.connectors.filter((c) => c.enabled).length} on · ${r.connectors.length} added` : "Add tools from the catalog"))
      .catch(() => {});
    api<{ memories: unknown[] }>("/api/memories").then((r) => set("memory")(r.memories.length ? count(r.memories.length, "note") : "What the assistant knows about you")).catch(() => {});
    api<{ secrets: unknown[] }>("/api/secrets").then((r) => set("secrets")(r.secrets.length ? count(r.secrets.length, "secret") : "Keys and passwords for the AI")).catch(() => {});
    api<{ connected: boolean; login: string | null }>("/api/github").then((r) => set("github")(r.connected ? `@${r.login}` : "Not connected")).catch(() => {});
    api<{ gateways: Array<{ label: string }> }>("/api/gateways").then((r) => set("servers")(r.gateways.length ? r.gateways.map((g) => g.label).join(", ") : "No server connected")).catch(() => {});
  }, []);

  return (
    <Page>
      <Header title="Settings" />
      <div className="space-y-6 p-3">
        <Group title="AI">
          <Row href="/settings/models" ic={ICONS.models} title="Models" detail={s.models} />
          <Row href="/settings/apis" ic={ICONS.apis} title="APIs" detail={s.apis} />
          <Row href="/settings/connectors" ic={ICONS.connectors} title="MCP connectors" detail={s.connectors} />
          <Row href="/settings/memory" ic={ICONS.memory} title="Memory" detail={s.memory} />
          <Row href="/settings/secrets" ic={ICONS.secrets} title="Keys & secrets" detail={s.secrets} />
        </Group>
        <Group title="Code & servers">
          <Row href="/settings/github" ic={ICONS.github} title="GitHub" detail={s.github} />
          <Row href="/settings/servers" ic={ICONS.servers} title="Servers" detail={s.servers} />
        </Group>
        <Group title="You">
          {me?.isOwner && <Row href="/settings/people" ic={ICONS.people} title="People" detail="Invite people to this server" />}
          <Row href="/settings/account" ic={ICONS.account} title="Account" detail={me ? `${me.email}${me.isOwner ? " · owner" : ""}` : undefined} />
        </Group>
      </div>
    </Page>
  );
}
