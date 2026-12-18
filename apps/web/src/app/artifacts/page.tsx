"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { api, timeAgo } from "@/lib/client/api";
import { Artifact, ArtifactTile } from "@/components/Artifact";
import { cx, Empty, ErrorText, Header, Page } from "@/components/ui";

export interface ArtifactRow {
  path: string;
  caption: string;
  createdAt: string;
  threadId: string;
  threadTitle: string;
  projectId: string;
  projectName: string;
}

function Gallery() {
  const initial = useSearchParams().get("project");
  const [rows, setRows] = useState<ArtifactRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [project, setProject] = useState<string | null>(initial);
  const [open, setOpen] = useState<ArtifactRow | null>(null);

  useEffect(() => {
    api<{ artifacts: ArtifactRow[] }>("/api/artifacts")
      .then((r) => setRows(r.artifacts))
      .catch((e) => setErr((e as Error).message));
  }, []);

  const projects = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows ?? []) m.set(r.projectId, r.projectName);
    return [...m];
  }, [rows]);
  const shown = (rows ?? []).filter((r) => !project || r.projectId === project);

  return (
    <Page>
      <Header title="Artifacts" back={initial ? `/projects/${initial}` : undefined} />
      <div className="space-y-4 px-4 pt-3">
        <ErrorText>{err}</ErrorText>
        {projects.length > 1 && (
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4">
            {[[null, "All"] as const, ...projects].map(([id, name]) => (
              <button
                key={id ?? "all"}
                onClick={() => setProject(id)}
                className={cx("shrink-0 rounded-full px-3 py-1.5 text-[13px]", project === id ? "bg-white text-zinc-900" : "bg-white/10 text-zinc-300")}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        {rows && shown.length === 0 && (
          <Empty title="Nothing here yet">
            Videos, images, pages and other files the AI makes in your projects show up here and in the chat. Ask it in a project, for
            example &ldquo;render a 10 second intro video&rdquo;.
          </Empty>
        )}
        {!rows && !err && <div className="grid grid-cols-2 gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="aspect-video animate-pulse rounded-xl bg-white/5" />)}</div>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {shown.map((r) => (
            <ArtifactTile key={`${r.projectId}:${r.path}`} projectId={r.projectId} path={r.path} onOpen={() => setOpen(r)} />
          ))}
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/90 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur" role="dialog" aria-modal="true">
          <div className="flex items-center gap-2 px-3 py-2">
            <button onClick={() => setOpen(null)} className="rounded-full bg-white/10 px-3 py-1.5 text-[13px] text-zinc-200">Close</button>
            <div className="min-w-0 flex-1 text-right text-[12px] text-zinc-400">
              <span className="truncate">{open.projectName} · {timeAgo(open.createdAt)}</span>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            <Artifact projectId={open.projectId} path={open.path} caption={open.caption} />
            <Link href={`/chat/${open.threadId}`} className="mt-3 block text-center text-[13px] text-sky-400">
              Open the chat: {open.threadTitle}
            </Link>
          </div>
        </div>
      )}
    </Page>
  );
}

export default function ArtifactsPage() {
  return (
    <Suspense>
      <Gallery />
    </Suspense>
  );
}
