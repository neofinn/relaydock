"use client";
import { Fragment, type ReactNode } from "react";

/**
 * Small, safe Markdown renderer (no HTML injection): fenced code, headings,
 * lists, tables, quotes, inline code, bold/italic and links.
 */
function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<code key={k} className="rounded bg-white/10 px-1 py-0.5 font-mono text-[0.85em]">{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k}>{m[2].slice(2, -2)}</strong>);
    else if (m[3]) out.push(<em key={k}>{m[3].slice(1, -1)}</em>);
    else if (m[4]) {
      const label = m[4].slice(1, m[4].indexOf("]"));
      out.push(<a key={k} href={m[5]} target="_blank" rel="noreferrer noopener" className="text-sky-400 underline">{label}</a>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// GitHub-style tables: a header row, a |---|---| divider, then rows.
const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isDivider = (l: string) => /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*(:?-{2,}:?\s*)?\|?\s*$/.test(l);
const cells = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = line.match(/^```(\S*)/);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith("```")) code.push(lines[i++]!);
      i++;
      blocks.push(
        <div key={key++} className="my-2 overflow-hidden rounded-lg border border-white/10 bg-black/40">
          {fence[1] && <div className="border-b border-white/10 px-3 py-1 text-[11px] uppercase tracking-wide text-zinc-500">{fence[1]}</div>}
          <pre className="overflow-x-auto p-3 text-[13px] leading-relaxed"><code>{code.join("\n")}</code></pre>
        </div>,
      );
      continue;
    }
    if (isRow(line) && i + 1 < lines.length && isDivider(lines[i + 1]!)) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isRow(lines[i]!)) rows.push(cells(lines[i++]!));
      blocks.push(
        <div key={key++} className="my-2 overflow-x-auto rounded-lg border border-white/10">
          <table className="w-full border-collapse text-left text-[13.5px]">
            <thead className="bg-white/[0.04]">
              <tr>{head.map((c, j) => <th key={j} className="border-b border-white/10 px-2.5 py-1.5 font-semibold">{inline(c, j)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-t border-white/5 align-top">
                  {head.map((_, j) => <td key={j} className="min-w-[7rem] px-2.5 py-1.5">{inline(r[j] ?? "", j)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) {
      const size = ["text-lg", "text-base", "text-[15px]", "text-sm"][h[1]!.length - 1];
      blocks.push(<p key={key++} className={`mt-3 mb-1 font-semibold ${size}`}>{inline(h[2]!, key)}</p>);
      i++;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*]|\d+\.)\s+/, ""));
      const L = ordered ? "ol" : "ul";
      blocks.push(
        <L key={key++} className={`my-1 space-y-0.5 pl-5 ${ordered ? "list-decimal" : "list-disc"}`}>
          {items.map((it, j) => <li key={j}>{inline(it, j)}</li>)}
        </L>,
      );
      continue;
    }
    if (line.startsWith(">")) {
      blocks.push(<blockquote key={key++} className="my-1 border-l-2 border-white/20 pl-3 text-zinc-400">{inline(line.replace(/^>\s?/, ""), key)}</blockquote>);
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(```|#{1,4}\s|\s*([-*]|\d+\.)\s|>)/.test(lines[i]!) && !(isRow(lines[i]!) && isDivider(lines[i + 1] ?? ""))) para.push(lines[i++]!);
    blocks.push(
      <p key={key++} className="my-1.5 leading-relaxed">
        {para.map((p, j) => <Fragment key={j}>{j > 0 && <br />}{inline(p, j)}</Fragment>)}
      </p>,
    );
  }
  return <div className="break-words text-[15px]">{blocks}</div>;
}
