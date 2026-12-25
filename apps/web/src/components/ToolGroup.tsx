"use client";
import { useState } from "react";
import { generatedMedia, requestedSecret, shownFile, type ToolCallView } from "@/lib/events";
import { SecretForm } from "./SecretForm";
import { Artifact, MediaCard } from "./Artifact";
import { ToolCard } from "./ToolCard";
import { cx } from "./ui";

/**
 * A run of tool calls folded into one quiet line ("7 steps"), like a chat app's activity summary.
 * Calls waiting for approval always show in full below it; the rest open on tap.
 */
export function ToolGroup({
  calls,
  liveOutput,
  projectId,
  onSecretSaved,
}: {
  calls: ToolCallView[];
  liveOutput: Record<string, string>;
  projectId?: string;
  /** A key the assistant asked for (request_secret) was saved in its form. */
  onSecretSaved?: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const pending = calls.filter((c) => c.status === "pending_approval");
  const rest = calls.filter((c) => c.status !== "pending_approval");
  const running = rest.find((c) => c.status === "running" || c.status === "approved");
  const failed = rest.filter((c) => c.status === "failed").length;
  const last = running ?? rest[rest.length - 1];

  return (
    <div className="space-y-2">
      {rest.length > 0 && (
        <div>
          <button
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="flex w-full items-center gap-2 rounded-xl px-1 py-1.5 text-left text-[13px] text-zinc-400 active:bg-white/5"
          >
            {running ? (
              <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-zinc-600 border-t-sky-400" />
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0 text-zinc-500">
                <path d="M5 12l5 5L20 7" />
              </svg>
            )}
            <span className="min-w-0 flex-1 truncate">
              {running ? running.title : `${rest.length} step${rest.length > 1 ? "s" : ""}`}
              {!running && last && <span className="text-zinc-600"> · {last.title}</span>}
            </span>
            {failed > 0 && <span className="shrink-0 text-[12px] text-red-300/80">{failed} failed</span>}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={cx("shrink-0 transition-transform", open && "rotate-90")}>
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
          {open && (
            <div className="mt-1 space-y-0.5 border-l border-white/10 pl-2">
              {rest.map((c) => <ToolCard key={c.id} call={c} liveOutput={liveOutput[c.id]} compact />)}
            </div>
          )}
        </div>
      )}
      {pending.map((c) => <ToolCard key={c.id} call={c} liveOutput={liveOutput[c.id]} />)}
      {rest.map((c) => {
        const r = requestedSecret(c);
        return r ? <SecretRequest key={`s-${c.id}`} {...r} onSaved={onSecretSaved} /> : null;
      })}
      {rest.flatMap((c) => generatedMedia(c).map((m) => <MediaCard key={`m-${m.id}`} id={m.id} kind={m.kind} caption={inputPrompt(c.input)} />))}
      {projectId &&
        rest.map((c) => {
          const f = shownFile(c);
          return f ? <Artifact key={`a-${c.id}`} projectId={projectId} path={f.path} caption={f.caption} /> : null;
        })}
    </div>
  );
}

const inputPrompt = (input: unknown) => {
  const p = (input as { prompt?: unknown } | null)?.prompt;
  return typeof p === "string" ? p : "";
};

/** The secure form a request_secret call shows: the value goes to the server, never into the chat. */
function SecretRequest({ name, reason, where, onSaved }: { name: string; reason: string; where: string; onSaved?: (name: string) => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-2 rounded-2xl border border-amber-400/25 bg-amber-400/5 p-3">
      <p className="flex items-center gap-2 text-[14px] font-medium">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-amber-300"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></svg>
        <span>The assistant needs <span className="font-mono">${name}</span></span>
      </p>
      {saved ? (
        <p className="text-[13px] text-emerald-300">✓ Saved. The assistant can use ${name} now.</p>
      ) : (
        <SecretForm
          initial={{ name }}
          lockName
          reason={reason}
          where={where || undefined}
          submitLabel="Save securely"
          onSaved={(n) => {
            setSaved(true);
            onSaved?.(n);
          }}
        />
      )}
    </div>
  );
}
