"use client";
import { useState, type ReactNode } from "react";
import { cx } from "@/components/ui";

/**
 * One connected item as a compact row (name, a line of detail, status). Tap it to show its details and buttons,
 * so a long list of providers or connectors stays short.
 */
export function ItemRow({
  title,
  detail,
  badges,
  children,
  defaultOpen = false,
}: {
  title: ReactNode;
  detail?: ReactNode;
  badges?: ReactNode;
  children?: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-white/5 last:border-b-0">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-white/5" aria-expanded={open}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">{title}</span>
          {detail && <span className="block truncate text-[12px] text-zinc-500">{detail}</span>}
        </span>
        {badges && <span className="flex shrink-0 items-center gap-1">{badges}</span>}
        {children && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={cx("shrink-0 text-zinc-500 transition-transform", open && "rotate-90")}>
            <path d="M9 6l6 6-6 6" />
          </svg>
        )}
      </button>
      {open && children && <div className="space-y-2 px-4 pb-3">{children}</div>}
    </div>
  );
}

/** A rounded group of rows. */
export function RowList({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70">{children}</div>;
}

/** A small green / grey dot for on and off. */
export function Dot({ on, title }: { on: boolean; title?: string }) {
  return <span title={title} className={cx("inline-block h-2 w-2 rounded-full", on ? "bg-emerald-400" : "bg-zinc-600")} />;
}

/** Section heading with an optional action (e.g. Add). */
export function SectionHead({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-1">
      <h2 className="text-[13px] font-semibold uppercase tracking-wide text-zinc-500">{title}</h2>
      {action}
    </div>
  );
}

export const smallBtn = "min-h-9 px-3 text-[13px]";
export const selectCls = "min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3";
