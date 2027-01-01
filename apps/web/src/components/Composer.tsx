"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/client/api";
import { cx } from "./ui";
import { AttachmentChips, PlusMenu, SecretBanner, useAttachments, useSecretsIn } from "./Attach";
import { ModelSelect, useProviderModels, type ModelChoice } from "./ModelSelect";
import { EffortSelect } from "./EffortSelect";
import type { Effort } from "@/lib/effort";


/** What the message box sends: text, photos for the model, and whether to keep pasted keys as typed. */
export interface Outgoing {
  text: string;
  images?: Array<{ mediaType: string; data: string }>;
  keepSecrets?: boolean;
}

/** Create a chat (optionally in a project) and send its first message. Returns the new chat's id. */
export async function startChat(msg: Outgoing, opts: { providerConfigId?: string | null; model?: string | null; projectId?: string | null; effort?: Effort | "" | null }) {
  const { id } = await api<{ id: string }>("/api/threads", {
    body: { providerConfigId: opts.providerConfigId || null, model: opts.model ?? null, projectId: opts.projectId ?? null, effort: opts.effort || null },
  });
  await api(`/api/threads/${id}/messages`, {
    body: { text: msg.text, images: msg.images?.length ? msg.images : undefined, keepSecrets: msg.keepSecrets || undefined },
  });
  return id;
}

/**
 * The message box used to start a chat: text, a model picker (defaults to the default provider) and send.
 * `footer` sits under the box (e.g. a project's "work on its own" switch).
 */
export function Composer({
  placeholder,
  onSend,
  footer,
  autoFocus,
  projectId,
}: {
  placeholder: string;
  onSend: (msg: Outgoing, choice: ModelChoice & { effort?: Effort | "" }) => Promise<void>;
  footer?: ReactNode;
  autoFocus?: boolean;
  /** Files attached here go into this project's workspace. */
  projectId?: string;
}) {
  const { providers } = useProviderModels();
  const [choice, setChoice] = useState<ModelChoice | null>(null);
  const [effort, setEffort] = useState<Effort | "">("");
  const providerId = choice?.providerId ?? "";
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const attach = useAttachments({ projectId });
  const secrets = useSecretsIn(text);
  const [keepSecrets, setKeepSecrets] = useState(false);

  // Start on the default provider's default model.
  useEffect(() => {
    if (choice || !providers?.length) return;
    const p = providers.find((x) => x.isDefault) ?? providers[0]!;
    setChoice({ providerId: p.id, model: null });
  }, [providers, choice]);

  const canSend = (!!text.trim() || attach.ready.length > 0) && !attach.busy;
  async function send() {
    if (!canSend || busy || !providerId) return;
    const msg = attach.build(text.trim());
    setBusy(true);
    setErr(null);
    try {
      await onSend({ ...msg, keepSecrets }, { ...choice!, effort });
      setText("");
      attach.clear();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (providers?.length === 0)
    return (
      <div className="rounded-3xl border border-white/10 bg-zinc-900 p-4 text-[14px] text-zinc-400">
        Add a model to start chatting. <Link href="/settings/models" className="text-sky-400">Open Settings</Link>
      </div>
    );

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className="rounded-3xl border border-white/10 bg-zinc-900 px-3 pt-3 pb-2 focus-within:border-white/20"
      >
        <AttachmentChips items={attach.items} onRemove={attach.remove} />
        <SecretBanner text={text} found={secrets} keep={keepSecrets} onKeep={setKeepSecrets} onConnected={(key) => setText((t) => t.split(key).join("").trim())} />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
              e.preventDefault();
              void send();
            }
          }}
          autoFocus={autoFocus}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files);
            if (files.length) {
              e.preventDefault();
              attach.add(files);
            }
          }}
          rows={2}
          placeholder={placeholder}
          aria-label="Message"
          className="max-h-60 min-h-12 w-full resize-none bg-transparent px-1 text-[16px] leading-snug placeholder:text-zinc-500 focus:outline-none"
          style={{ fieldSizing: "content" } as React.CSSProperties}
        />
        <div className="mt-1 flex items-center gap-2">
          <span className="-ml-1 scale-[0.82]">
            <PlusMenu onFiles={attach.add} filesHint={projectId ? "Into the project's workspace" : "Text files; others need a project"} />
          </span>
          <ModelSelect
            providers={providers ?? []}
            value={choice}
            onChange={setChoice}
            placeholder="Model"
            className="rounded-full px-2 py-1 text-[13px] text-zinc-400 active:bg-white/5"
          />
          <EffortSelect value={effort} onChange={setEffort} className="rounded-full px-2 py-1 text-[13px] text-zinc-400 active:bg-white/5" />
          <span className="flex-1" />
          <button
            type="submit"
            disabled={!canSend || busy || !providerId}
            aria-label="Send"
            className={cx("flex h-9 w-9 items-center justify-center rounded-full transition-colors", canSend && !busy ? "bg-sky-500 text-white" : "bg-white/10 text-zinc-500")}
          >
            {busy ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
            )}
          </button>
        </div>
      </form>
      {err && <p className="mt-2 rounded-lg bg-red-500/10 px-3 py-2 text-[13px] text-red-300">{err}</p>}
      {footer}
    </div>
  );
}
