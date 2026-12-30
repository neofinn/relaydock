"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formatBytes, uploadToProject, uploadToServer } from "@/lib/client/upload";
import { findSecrets, firstUrl, type FoundSecret } from "@/lib/secret-scan";
import { AddApi } from "./ApiConnections";
import { SecretForm } from "./SecretForm";
import { cx } from "./ui";

/** Where attached files go: a project's workspace, the server (technician chat), or nowhere (a plain chat). */
export interface AttachTarget {
  projectId?: string | null;
  gatewayId?: string | null;
}

/** A photo or file attached to the next message. */
export interface Attachment {
  key: string;
  name: string;
  type: string;
  size: number;
  sent: number;
  /** Where it landed (project workspace or server), once uploaded. */
  path?: string;
  error?: string;
  /** A photo sent to the model itself (shrunk on the phone). */
  image?: { mediaType: string; data: string; preview: string };
  /** A small text file put into the message (plain chats). */
  text?: string;
}

const MAX_IMAGE_SIDE = 1600;
export const MAX_INLINE_TEXT = 200_000;
export const TEXT_EXT = /\.(txt|md|csv|tsv|json|ya?ml|toml|ini|env|log|xml|html?|css|js|jsx|ts|tsx|py|rb|go|rs|java|kt|swift|c|h|cpp|sh|sql|php)$/i;

/** A photo as JPEG, at most 1600 px on its longest side (small enough to send, sharp enough to read). */
export async function shrinkImage(file: File): Promise<{ mediaType: string; data: string; preview: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const g = canvas.getContext("2d");
  if (!g) throw new Error("Could not read the photo");
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const keepPng = file.type === "image/png" && file.size < 1_500_000 && scale === 1;
  const url = keepPng ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.85);
  const comma = url.indexOf(",");
  return { mediaType: keepPng ? "image/png" : "image/jpeg", data: url.slice(comma + 1), preview: url };
}

/**
 * Attachments for the message box. Photos go to the model itself (so it can see them) and, in a project or the
 * technician chat, are also uploaded so commands can use the file. Other files are uploaded there; in a plain chat,
 * small text files are put into the message.
 */
export function useAttachments(target: AttachTarget) {
  const [items, setItems] = useState<Attachment[]>([]);
  const queue = useRef(Promise.resolve());

  const update = useCallback((key: string, patch: Partial<Attachment>) => setItems((l) => l.map((a) => (a.key === key ? { ...a, ...patch } : a))), []);

  const add = useCallback(
    (files: FileList | File[] | null) => {
      if (!files) return;
      for (const file of Array.from(files)) {
        const key = crypto.randomUUID();
        setItems((l) => [...l, { key, name: file.name || "file", type: file.type, size: file.size, sent: 0 }]);
        const isImage = /^image\/(jpeg|png|webp|gif|heic|heif)$/.test(file.type);
        const upload = target.projectId
          ? (f: File, p: (n: number) => void) => uploadToProject(target.projectId!, f, p)
          : target.gatewayId
            ? (f: File, p: (n: number) => void) => uploadToServer(target.gatewayId!, f, p)
            : null;

        void (async () => {
          if (isImage) {
            try {
              update(key, { image: await shrinkImage(file) });
            } catch {
              if (!upload) return update(key, { error: "This photo couldn't be read. Try a JPEG or PNG." });
            }
          }
          if (upload) {
            queue.current = queue.current.then(() =>
              upload(file, (sent) => update(key, { sent }))
                .then((r) => update(key, { path: r.path, sent: file.size }))
                .catch((e: Error) => update(key, { error: e.message })),
            );
            return;
          }
          if (isImage) return update(key, { sent: file.size });
          if ((file.type.startsWith("text/") || /json|xml|yaml|javascript/.test(file.type) || TEXT_EXT.test(file.name)) && file.size <= MAX_INLINE_TEXT) {
            const text = await file.text();
            return update(key, { text, sent: file.size });
          }
          update(key, {
            error: file.type.startsWith("video/")
              ? "Videos need a project (or the technician chat): attach it in a project chat so the AI can work on it."
              : `${file.name} can't go into a plain chat. Open a project and attach it there so the AI can use it.`,
          });
        })();
      }
    },
    [target.projectId, target.gatewayId, update],
  );

  const remove = useCallback((key: string) => setItems((l) => l.filter((a) => a.key !== key)), []);
  const clear = useCallback(() => setItems([]), []);
  const done = (a: Attachment) => !!a.error || !!a.path || a.text !== undefined || (!!a.image && !target.projectId && !target.gatewayId);
  const busy = items.some((a) => !done(a));
  const ready = items.filter((a) => !a.error && done(a));

  /** The message to send: the text plus where uploaded files are, small text files, and photos for the model. */
  const build = (text: string) => {
    let out = text;
    const uploaded = ready.filter((a) => a.path);
    if (uploaded.length) {
      const where = target.projectId ? "to the project workspace" : "to the server";
      out = `${out || "Please look at the attached files."}\n\nAttached (uploaded ${where}):\n${uploaded
        .map((a) => `- ${a.path} (${a.type || "file"}, ${formatBytes(a.size)})`)
        .join("\n")}`;
    }
    for (const a of ready.filter((x) => x.text !== undefined)) out += `\n\nAttached file ${a.name}:\n\`\`\`\n${a.text}\n\`\`\``;
    const images = ready.filter((a) => a.image).map((a) => ({ mediaType: a.image!.mediaType, data: a.image!.data }));
    return { text: out.trim(), images };
  };

  return { items, add, remove, clear, busy, ready, build };
}

/** The attached items above the message box: photo thumbnails and file chips with progress. */
export function AttachmentChips({ items, onRemove }: { items: Attachment[]; onRemove: (key: string) => void }) {
  if (!items.length) return null;
  const firstError = items.find((a) => a.error)?.error;
  return (
    <div className="mb-2 flex flex-wrap items-end gap-1.5">
      {items.map((a) => {
        const pct = a.size ? Math.floor((a.sent / a.size) * 100) : 0;
        const finished = !!a.error || !!a.path || a.text !== undefined || (a.image && a.sent >= a.size);
        return a.image && !a.error ? (
          <span key={a.key} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.image.preview} alt={a.name} className="h-16 w-16 rounded-xl object-cover" />
            {!finished && <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/50 text-[11px]">{pct}%</span>}
            <button type="button" onClick={() => onRemove(a.key)} aria-label={`Remove ${a.name}`} className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-700 text-[12px] leading-none">×</button>
          </span>
        ) : (
          <span key={a.key} className={cx("flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-[12px]", a.error ? "bg-red-500/15 text-red-300" : "bg-white/10 text-zinc-300")}>
            <span className="max-w-44 truncate">{a.name}</span>
            <span className="shrink-0 text-zinc-500">{a.error ? "failed" : finished ? formatBytes(a.size) : `${pct}%`}</span>
            <button type="button" onClick={() => onRemove(a.key)} aria-label={`Remove ${a.name}`} className="-mr-1 px-1 text-zinc-400">×</button>
          </span>
        );
      })}
      {firstError && <p className="w-full text-[12px] text-red-300">{firstError}</p>}
    </div>
  );
}

/** A sheet that slides up from the bottom (forms opened from the message box). */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-white/10 bg-zinc-900 p-4 pb-[calc(env(safe-area-inset-bottom)+16px)]"
      >
        <div className="mb-3 flex items-center gap-2">
          <h2 className="flex-1 text-[17px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-full bg-white/10 px-3 py-1 text-[13px]">Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

const menuItem = "flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] active:bg-white/5";

/**
 * The + button next to the message box: photos and videos, the camera, any file, a key or password (saved privately),
 * or an API to connect.
 */
export function PlusMenu({ onFiles, filesHint, disabled }: { onFiles: (files: FileList) => void; filesHint: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState<"secret" | "api" | null>(null);
  const photos = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const pick = (r: React.RefObject<HTMLInputElement | null>) => {
    setOpen(false);
    r.current?.click();
  };
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) onFiles(e.target.files);
    e.target.value = "";
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-label="Add photos, files or a key"
        aria-expanded={open}
        className={cx("flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-zinc-200 transition-transform active:bg-white/15 disabled:opacity-40", open && "rotate-45")}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
      </button>
      <input ref={photos} type="file" accept="image/*,video/*" multiple className="hidden" onChange={onChange} />
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={onChange} />
      <input ref={files} type="file" multiple className="hidden" onChange={onChange} />
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute bottom-14 left-0 z-40 w-64 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900 shadow-2xl">
            <button type="button" className={menuItem} onClick={() => pick(photos)}>
              <MenuIcon d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01" />Photos & videos
            </button>
            <button type="button" className={menuItem} onClick={() => pick(camera)}>
              <MenuIcon d="M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 100-8 4 4 0 000 8z" />Take a photo
            </button>
            <button type="button" className={menuItem} onClick={() => pick(files)}>
              <MenuIcon d="M14 3H6v18h12V7zM14 3v4h4" />
              <span className="min-w-0">
                Files
                <span className="block truncate text-[11px] text-zinc-500">{filesHint}</span>
              </span>
            </button>
            <div className="border-t border-white/10" />
            <button type="button" className={menuItem} onClick={() => { setOpen(false); setSheet("secret"); }}>
              <MenuIcon d="M5 11h14v10H5zM8 11V7a4 4 0 018 0v4" />Add a key or password
            </button>
            <button type="button" className={menuItem} onClick={() => { setOpen(false); setSheet("api"); }}>
              <MenuIcon d="M8 9l-4 3 4 3M16 9l4 3-4 3M14 5l-4 14" />Connect an API
            </button>
          </div>
        </>
      )}
      <Sheet open={sheet === "secret"} onClose={() => setSheet(null)} title="Add a key or password">
        <p className="mb-3 text-[13px] text-zinc-400">Saved encrypted on your server. The AI uses it by name ($NAME) in commands and never sees the value.</p>
        <SecretForm onSaved={() => setTimeout(() => setSheet(null), 900)} />
      </Sheet>
      <Sheet open={sheet === "api"} onClose={() => setSheet(null)} title="Connect an API">
        <AddApi onDone={() => setSheet(null)} />
      </Sheet>
    </div>
  );
}

function MenuIcon({ d }: { d: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-zinc-400">
      <path d={d} />
    </svg>
  );
}

/** Keys found in the text being typed (checked as you type, so the warning shows before sending). */
export function useSecretsIn(text: string): FoundSecret[] {
  const [found, setFound] = useState<FoundSecret[]>([]);
  useEffect(() => {
    const t = setTimeout(() => setFound(text.length >= 8 ? findSecrets(text) : []), 250);
    return () => clearTimeout(t);
  }, [text]);
  return found;
}

/**
 * Shown when the message holds a key: it will be saved privately and the AI only gets its name. With a link (or an AI
 * key), it offers to set the API up properly instead.
 */
export function SecretBanner({
  text,
  found,
  keep,
  onKeep,
  onConnected,
}: {
  text: string;
  found: FoundSecret[];
  keep: boolean;
  onKeep: (keep: boolean) => void;
  /** The API was connected from the banner: take the key out of the message. */
  onConnected: (key: string) => void;
}) {
  const [api, setApi] = useState(false);
  const url = useMemo(() => firstUrl(text), [text]);
  if (!found.length) return null;
  const first = found[0]!;
  const apiLike = !!url || /API|KEY|TOKEN/.test(first.name);
  const names = found.map((s) => `$${s.name}`).join(", ");
  return (
    <div className="mb-2 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[13px]">
      {keep ? (
        <p className="text-amber-200">
          The {found.length > 1 ? "keys" : first.service} will be sent to the AI as typed.{" "}
          <button type="button" className="underline" onClick={() => onKeep(false)}>Protect it</button>
        </p>
      ) : (
        <p className="text-amber-100">
          🔒 Found {found.length > 1 ? `${found.length} keys` : `a ${first.service}`}. On send {found.length > 1 ? "they're" : "it's"} saved privately as{" "}
          <span className="font-mono">{names}</span> and the AI only sees the name.
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap gap-2">
        {apiLike && (
          <button type="button" onClick={() => setApi(true)} className="rounded-full bg-white/15 px-3 py-1 text-[12px] text-white">
            Set up as an API{url ? "" : "…"}
          </button>
        )}
        {!keep && (
          <button type="button" onClick={() => onKeep(true)} className="rounded-full px-2 py-1 text-[12px] text-amber-200/80">
            Send as is
          </button>
        )}
      </div>
      <Sheet open={api} onClose={() => setApi(false)} title="Connect an API">
        <p className="mb-3 text-[13px] text-zinc-400">
          {url ? "The link and key from your message are filled in." : "Your key is filled in: add the API's website or docs link and press Detect."} The key is saved encrypted and the AI calls the API without seeing it.
        </p>
        <AddApi
          initial={{ url: url ?? "", key: first.value }}
          onDone={() => {
            setApi(false);
            onConnected(first.value);
          }}
        />
      </Sheet>
    </div>
  );
}
