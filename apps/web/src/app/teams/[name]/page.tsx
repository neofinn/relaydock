"use client";
import Link from "next/link";
import { use } from "react";
import { TeamChat } from "@/components/TeamChat";
import { Header } from "@/components/ui";

/** A deployed team's own chat (opened from the menu under Teams): the Manager works with that team's bots. */
export default function DeployedTeamPage({ params }: { params: Promise<{ name: string }> }) {
  const name = decodeURIComponent(use(params).name);
  return (
    <div className="flex h-dvh flex-col">
      <Header
        title={name}
        right={<Link href="/team" className="rounded-full bg-white/10 px-3 py-1 text-[12px] text-zinc-300">All teams</Link>}
      />
      <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col">
        <TeamChat key={name} team={name} />
      </div>
    </div>
  );
}
