"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { cx } from "@/components/ui";

/** Signed base URLs for a project's files (/f/<token>/), fetched once per project and renewed before they expire. */
const links = new Map<string, Promise<{ base: string; expiresAt: number }>>();
function projectFiles(projectId: string) {
  let p = links.get(projectId);
  if (!p) {
    p = api<{ base: string; expiresAt: number }>(`/api/projects/${projectId}/files/link`);
    links.set(projectId, p);
    p.then(
      (l) => setTimeout(() => links.delete(projectId), Math.max(60_000, l.expiresAt - Date.now() - 30 * 60_000)),
      () => links.delete(projectId),
    );
  }
  return p;
}

export function useFileUrl(projectId: string, path: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const rel = path.replace(/^\/workspace\//, "").replace(/^\.?\//, "");
    projectFiles(projectId)
      .then((l) => live && setUrl(l.base + rel.split("/").map(encodeURIComponent).join("/")))
      .catch(() => live && setUrl(null));
    return () => {
      live = false;
    };
  }, [projectId, path]);
  return url;
}

export type ArtifactKind = "video" | "audio" | "image" | "page" | "pdf" | "file";
export function artifactKind(path: string): ArtifactKind {
  const ext = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  if (["mp4", "m4v", "webm", "mov", "mkv"].includes(ext)) return "video";
  if (["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac"].includes(ext)) return "audio";
  if (["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"].includes(ext)) return "image";
  if (["html", "htm"].includes(ext)) return "page";
  if (ext === "pdf") return "pdf";
  return "file";
}

const fileName = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

/** A file the AI made, shown in place: videos and audio play, images show, pages open in a sandboxed preview. */
export function Artifact({ projectId, path, caption }: { projectId: string; path: string; caption?: string }) {
  const url = useFileUrl(projectId, path);
  const kind = artifactKind(path);
  const [failed, setFailed] = useState(false);
  const name = fileName(path);

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900">
      {failed ? (
        <p className="px-4 py-6 text-center text-[13px] text-zinc-400">Couldn&apos;t load this file. If the project&apos;s environment is stopped, start it and try again.</p>
      ) : !url ? (
        <div className="h-40 animate-pulse bg-white/5" />
      ) : kind === "video" ? (
        <video src={url} controls playsInline preload="metadata" className="max-h-[70vh] w-full bg-black" onError={() => setFailed(true)} />
      ) : kind === "audio" ? (
        <audio src={url} controls preload="metadata" className="w-full p-3" onError={() => setFailed(true)} />
      ) : kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={caption || name} className="max-h-[70vh] w-full bg-black object-contain" onError={() => setFailed(true)} />
      ) : kind === "page" ? (
        <iframe src={url} title={name} sandbox="allow-scripts allow-forms allow-popups allow-modals allow-presentation" className="h-[60vh] w-full bg-white" />
      ) : (
        <div className="flex items-center gap-3 px-4 py-4">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/10 text-[11px] font-semibold uppercase text-zinc-300">
            {name.split(".").pop()?.slice(0, 4) || "file"}
          </span>
          <span className="min-w-0 flex-1 truncate text-[14px] text-zinc-200">{name}</span>
        </div>
      )}
      <div className="flex items-center gap-2 border-t border-white/10 px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] text-zinc-200">{name}</p>
          {caption && <p className="truncate text-[12px] text-zinc-500">{caption}</p>}
        </div>
        {url && (kind === "page" || kind === "pdf") && (
          <a href={url} target="_blank" rel="noopener" className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-[12px] text-zinc-200">
            Open
          </a>
        )}
        {url && (
          <a href={`${url}?download=1`} download={name} className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-[12px] text-zinc-200">
            Download
          </a>
        )}
      </div>
    </div>
  );
}

/** An image or video the assistant made in the chat (generate_image / generate_video), served from /api/media/:id. */
export function MediaCard({ id, kind, caption }: { id: string; kind: "image" | "video"; caption?: string }) {
  const url = `/api/media/${id}`;
  const [failed, setFailed] = useState(false);
  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900">
      {failed ? (
        <p className="px-4 py-6 text-center text-[13px] text-zinc-400">Couldn&apos;t load this {kind}.</p>
      ) : kind === "video" ? (
        <video src={url} controls playsInline preload="metadata" className="max-h-[70vh] w-full bg-black" onError={() => setFailed(true)} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={caption || "Generated image"} className="max-h-[70vh] w-full bg-black object-contain" onError={() => setFailed(true)} />
      )}
      <div className="flex items-center gap-2 border-t border-white/10 px-3 py-2">
        <p className="min-w-0 flex-1 truncate text-[12px] text-zinc-500">{caption}</p>
        {kind === "image" && (
          <a href={url} target="_blank" rel="noopener" className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-[12px] text-zinc-200">
            Open
          </a>
        )}
        <a href={`${url}?download=1`} className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-[12px] text-zinc-200">
          Save
        </a>
      </div>
    </div>
  );
}

/** A small tile for the Artifacts gallery. */
export function ArtifactTile({ projectId, path, onOpen }: { projectId: string; path: string; onOpen: () => void }) {
  const url = useFileUrl(projectId, path);
  const kind = artifactKind(path);
  const name = fileName(path);
  return (
    <button onClick={onOpen} className="group overflow-hidden rounded-xl border border-white/10 bg-zinc-900 text-left active:opacity-80">
      <div className="relative aspect-video w-full bg-black">
        {url && kind === "image" && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
        )}
        {url && kind === "video" && <video src={`${url}#t=0.1`} muted playsInline preload="metadata" className="h-full w-full object-cover" />}
        {(kind !== "image" && kind !== "video") && (
          <span className="absolute inset-0 grid place-items-center text-[12px] font-semibold uppercase tracking-wide text-zinc-400">
            {kind === "page" ? "Web page" : kind === "audio" ? "Audio" : kind === "pdf" ? "PDF" : name.split(".").pop()?.slice(0, 5) || "File"}
          </span>
        )}
        {kind === "video" && (
          <span className="absolute bottom-1.5 left-1.5 grid h-6 w-6 place-items-center rounded-full bg-black/60">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="white"><path d="M6 4l15 8-15 8z" /></svg>
          </span>
        )}
      </div>
      <p className={cx("truncate px-2 py-1.5 text-[12px] text-zinc-300")}>{name}</p>
    </button>
  );
}
