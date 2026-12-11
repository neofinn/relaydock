"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, timeAgo } from "@/lib/client/api";
import { Badge, Button, Empty, ErrorText, Header, Page } from "@/components/ui";
import { NewChatSheet } from "@/components/NewChatSheet";

interface ThreadRow {
  id: string;
  title: string;
  status: string;
  projectName: string | null;
  updatedAt: string;
}

export default function Home() {
  const router = useRouter();
  const [threads, setThreads] = useState<ThreadRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    api<{ threads: ThreadRow[] }>("/api/threads").then((r) => setThreads(r.threads)).catch((e) => setErr(e.message));
  }, []);

  return (
    <Page>
      <Header
        title="Chats"
        right={
          <Button variant="ghost" className="px-2" onClick={() => setSheet(true)} aria-label="New chat">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 5v14M5 12h14" /></svg>
          </Button>
        }
      />
      <ErrorText>{err}</ErrorText>
      {threads?.length === 0 && (
        <Empty title="No chats yet">
          <p>Add a model in Settings, then start a chat.</p>
          <Button className="mt-4" onClick={() => setSheet(true)}>New chat</Button>
        </Empty>
      )}
      <ul className="divide-y divide-white/5">
        {threads?.map((t) => (
          <li key={t.id}>
            <Link href={`/chat/${t.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-white/5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium">{t.title}</p>
                <p className="truncate text-[13px] text-zinc-500">{t.projectName ?? "No project"}</p>
              </div>
              {t.status === "awaiting_approval" && <Badge tone="amber">Approval</Badge>}
              {t.status === "running" && <Badge tone="sky">Running</Badge>}
              {t.status === "error" && <Badge tone="red">Error</Badge>}
              <span className="text-[12px] text-zinc-500">{timeAgo(t.updatedAt)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {sheet && <NewChatSheet onClose={() => setSheet(false)} onCreated={(id) => router.push(`/chat/${id}`)} />}
    </Page>
  );
}
