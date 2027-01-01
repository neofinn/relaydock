"use client";
import { EFFORTS, EFFORT_LABEL, type Effort } from "@/lib/effort";
import { cx } from "./ui";

/** A tap-to-change effort picker (how hard the model thinks). "" = the model connection's own setting. */
export function EffortSelect({
  value,
  onChange,
  disabled,
  className,
}: {
  value: Effort | "" | null | undefined;
  onChange: (e: Effort | "") => void;
  disabled?: boolean;
  className?: string;
}) {
  const v = value ?? "";
  return (
    <label className={cx("relative inline-flex min-w-0 items-center gap-1", className)}>
      <span className="truncate">{v ? `Effort: ${EFFORT_LABEL[v]}` : "Effort: Auto"}</span>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0"><path d="M6 9l6 6 6-6" /></svg>
      <select aria-label="Effort" disabled={disabled} value={v} onChange={(e) => onChange(e.target.value as Effort | "")} className="absolute inset-0 w-full opacity-0">
        <option value="">Auto (the model&apos;s setting)</option>
        {EFFORTS.map((e) => (
          <option key={e} value={e}>{EFFORT_LABEL[e]}</option>
        ))}
      </select>
    </label>
  );
}
