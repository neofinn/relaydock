"use client";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { Button, Header, Page } from "@/components/ui";
import { ApiConnections } from "@/components/ApiConnections";
import { People } from "@/components/People";
import { SwitchServer } from "@/components/SwitchServer";
import { Models } from "@/components/settings/Models";
import { Connectors } from "@/components/settings/Connectors";
import { Servers } from "@/components/settings/Servers";
import { GithubSettings } from "@/components/settings/GithubSettings";
import { Secrets } from "@/components/settings/Secrets";
import { Memory } from "@/components/settings/Memory";
import { SectionHead } from "@/components/settings/Row";

function Account() {
  const router = useRouter();
  const [me, setMe] = useState<{ email: string; isOwner: boolean } | null>(null);
  useEffect(() => {
    api<{ user: { email: string; isOwner: boolean } | null }>("/api/auth/state").then((s) => setMe(s.user)).catch(() => {});
  }, []);
  return (
    <section className="space-y-2">
      <SectionHead title="Account" />
      {me && <p className="px-1 text-[13px] text-zinc-500">Signed in as {me.email}{me.isOwner ? " (owner)" : ""}</p>}
      <Button variant="subtle" className="w-full" onClick={async () => { await api("/api/auth/logout", { body: {} }); router.replace("/login"); }}>Sign out</Button>
      <SwitchServer />
    </section>
  );
}

const SECTIONS: Record<string, { title: string; body: () => React.ReactNode }> = {
  models: { title: "Models", body: () => <Models /> },
  apis: { title: "APIs", body: () => <ApiConnections /> },
  connectors: { title: "MCP connectors", body: () => <Connectors /> },
  secrets: { title: "Keys & secrets", body: () => <Secrets /> },
  memory: { title: "Memory", body: () => <Memory /> },
  github: { title: "GitHub", body: () => <GithubSettings /> },
  servers: { title: "Servers", body: () => <Servers /> },
  people: { title: "People", body: () => <section className="space-y-2"><SectionHead title="People" /><People /></section> },
  account: { title: "Account", body: () => <Account /> },
};

/** One settings category on its own page. */
export default function SettingsSection({ params }: { params: Promise<{ section: string }> }) {
  const { section } = use(params);
  const s = SECTIONS[section];
  return (
    <Page>
      <Header title={s?.title ?? "Settings"} back="/settings" />
      <div className="space-y-6 p-3">{s ? s.body() : <p className="text-zinc-500">Unknown settings page.</p>}</div>
    </Page>
  );
}
