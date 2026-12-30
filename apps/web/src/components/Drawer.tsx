"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/client/api";
import { cx } from "./ui";

interface ChatRow { id: string; title: string; status: string; kind: string }
interface ProjectRow { id: string; name: string; envState: string }
interface TeamRow { name: string; deployed?: boolean }
interface GatewayRow { id: string; label: string; technicianMode: "off" | "ask" | "auto"; shared: boolean }

const DrawerContext = createContext<{ open: () => void } | null>(null);

/** The side menu: new chat, projects, recent chats and settings. Opened by the menu button in page headers. */
export function DrawerProvider({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  return (
    <DrawerContext.Provider value={{ open: () => setOpen(true) }}>
      {children}
      {isOpen && <Drawer onClose={() => setOpen(false)} path={path} />}
    </DrawerContext.Provider>
  );
}

export function MenuButton() {
  const ctx = useContext(DrawerContext);
  if (!ctx) return null;
  return (
    <button onClick={ctx.open} className="-ml-1 flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 active:bg-white/5" aria-label="Menu">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h10M4 17h16" /></svg>
    </button>
  );
}

export function NewChatButton() {
  return (
    <Link href="/" className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 active:bg-white/5" aria-label="New chat">
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4 12.5-12.5z" />
      </svg>
    </Link>
  );
}

function Drawer({ onClose, path }: { onClose: () => void; path: string }) {
  const [chats, setChats] = useState<ChatRow[] | null>(null);
  const [projects, setProjects] = useState<ProjectRow[] | null>(null);
  const [servers, setServers] = useState<GatewayRow[]>([]);
  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  const router = useRouter();
  useEffect(() => {
    // Servers whose technician this user can talk to: their own, with the technician on.
    api<{ gateways: GatewayRow[] }>("/api/gateways")
      .then((r) => setServers(r.gateways.filter((g) => !g.shared && g.technicianMode !== "off")))
      .catch(() => setServers([]));
    // Deployed teams (Team → Bots → Deploy); none when the team isn't installed.
    api<TeamRow[]>("/api/team/teams")
      .then((r) => setTeams(Array.isArray(r) ? r.filter((x) => x.deployed) : []))
      .catch(() => setTeams([]));
    api<{ threads: ChatRow[] }>("/api/threads?scope=chats").then((r) => setChats(r.threads)).catch(() => setChats([]));
    api<{ projects: ProjectRow[] }>("/api/projects").then((r) => setProjects(r.projects)).catch(() => setProjects([]));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function openTechnician(gatewayId: string) {
    setOpening(gatewayId);
    try {
      const t = await api<{ id: string }>("/api/technician", { body: { gatewayId } });
      router.push(`/chat/${t.id}`);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setOpening(null);
    }
  }

  const item = (active: boolean) => cx("flex min-h-10 items-center gap-3 rounded-xl px-3 text-[15px]", active ? "bg-white/10 text-white" : "text-zinc-300 active:bg-white/5");
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-label="Menu">
      <div className="absolute inset-0 bg-black/60 animate-[fade_.15s_ease-out]" onClick={onClose} />
      <nav className="absolute inset-y-0 left-0 flex w-[84%] max-w-[320px] flex-col bg-zinc-900 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-2xl animate-[slide_.2s_ease-out]">
        <div className="flex h-14 items-center px-4 text-[17px] font-semibold">RelayDock</div>
        <div className="px-2">
          <Link href="/" className={item(path === "/")}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
            New chat
          </Link>
          <Link href="/artifacts" className={item(path.startsWith("/artifacts"))}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><path d="M14 17.5h7M17.5 14v7" />
            </svg>
            Artifacts
          </Link>
          <Link href="/team" className={item(path.startsWith("/team"))}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><circle cx="17" cy="9" r="2.4" /><path d="M16 14.6c2.8.2 5 2 5 4.9" />
            </svg>
            Team
          </Link>
          {servers.map((g) => (
            <button key={g.id} onClick={() => void openTechnician(g.id)} disabled={!!opening} className={cx(item(false), "w-full text-left")}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14.7 6.3a4 4 0 00-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 005.4-5.4l-2.5 2.5-2.4-.6-.6-2.4 2.5-2.5z" />
              </svg>
              <span className="min-w-0 flex-1 truncate">{servers.length > 1 ? `Technician · ${g.label}` : "Technician"}</span>
              {opening === g.id && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />}
            </button>
          ))}
        </div>

        <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2">
          <div className="flex items-center justify-between px-3 pt-2 pb-1">
            <span className="text-[12px] font-medium tracking-wide text-zinc-500 uppercase">Projects</span>
            <Link href="/projects?new=1" className="text-[13px] text-sky-400">New</Link>
          </div>
          {projects?.length === 0 && <p className="px-3 py-1 text-[13px] text-zinc-500">Projects give the assistant a workspace to build in.</p>}
          {projects?.map((p) => (
            <Link key={p.id} href={`/projects/${p.id}`} className={item(path.startsWith(`/projects/${p.id}`))}>
              <span className={cx("h-2 w-2 shrink-0 rounded-full", p.envState === "running" ? "bg-emerald-400" : "bg-zinc-600")} />
              <span className="truncate">{p.name}</span>
            </Link>
          ))}
          {!!projects?.length && <Link href="/projects" className={cx(item(path === "/projects"), "text-[13px] text-zinc-500")}>All projects</Link>}

          {teams.length > 0 && (
            <>
              <div className="flex items-center justify-between px-3 pt-4 pb-1">
                <span className="text-[12px] font-medium tracking-wide text-zinc-500 uppercase">Teams</span>
                <Link href="/team" className="text-[13px] text-sky-400">Manage</Link>
              </div>
              {teams.map((t) => {
                const href = `/teams/${encodeURIComponent(t.name)}`;
                return (
                  <Link key={t.name} href={href} className={item(path === href)}>
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-sky-500/15 text-[12px] font-semibold text-sky-300">
                      {t.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="truncate">{t.name}</span>
                  </Link>
                );
              })}
            </>
          )}

          <div className="px-3 pt-4 pb-1 text-[12px] font-medium tracking-wide text-zinc-500 uppercase">Chats</div>
          {chats?.length === 0 && <p className="px-3 py-1 text-[13px] text-zinc-500">No chats yet.</p>}
          {chats?.map((c) => (
            <Link key={c.id} href={`/chat/${c.id}`} className={item(path === `/chat/${c.id}`)}>
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
              {c.status === "running" && <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400" />}
              {c.status === "awaiting_approval" && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />}
            </Link>
          ))}
        </div>

        <div className="border-t border-white/5 px-2 py-2">
          <Link href="/settings" className={item(path.startsWith("/settings"))}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
              <path d="M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 00-2-1.2L14.5 3h-4l-.4 2.6a7.5 7.5 0 00-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 000 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 002 1.2l.4 2.6h4l.4-2.6a7.5 7.5 0 002-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z" />
            </svg>
            Settings
          </Link>
        </div>
      </nav>
    </div>
  );
}
