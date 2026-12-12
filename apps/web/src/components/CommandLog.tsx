"use client";
import { useEffect, useRef } from "react";
import { cx } from "./ui";

/** Terminal-style log that sticks to the bottom while new output streams in. */
export function CommandLog({ text, live, className }: { text: string; live?: boolean; className?: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <pre
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
      className={cx("max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/70 p-3 font-mono text-[12px] leading-[1.45] text-zinc-300", className)}
    >
      {text || (live ? "…" : "(no output)")}
      {live && <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-zinc-400 align-middle" />}
    </pre>
  );
}
