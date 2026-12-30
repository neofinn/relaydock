/**
 * Chat history that survives a change of model provider.
 *
 * Messages are stored in the native format of the provider that wrote them (Anthropic Messages or OpenAI Chat
 * Completions). A chat can move to another provider (its own was deleted, or the user picked another model), so the
 * stored history may mix both formats. Each message's format is recognised from its shape, and history is converted to
 * the running provider's format when it is loaded. Messages already in that format pass through unchanged, so a chat
 * that never switched sends exactly what it always did.
 */
import type { DisplayParts } from "./providers/types";

export type HistoryFormat = "anthropic" | "openai_compatible";
type Native = Record<string, unknown>;
type Block = Record<string, unknown>;

/** Keys starting with "_" are this app's notes on a stored message (e.g. "_thinking"), never sent to a provider. */
function clean(m: Native): Native {
  const out: Native = {};
  for (const [k, v] of Object.entries(m)) if (!k.startsWith("_")) out[k] = v;
  return out;
}

/** OpenAI-style: a tool message, an assistant with tool_calls, or plain-string / null content. Else Anthropic blocks. */
export function formatOf(m: unknown): HistoryFormat {
  const n = m as Native;
  if (n.role === "tool" || "tool_calls" in n || typeof n.content === "string" || n.content === null || n.content === undefined)
    return "openai_compatible";
  return "anthropic";
}

/** Anthropic tool ids must match ^[a-zA-Z0-9_-]+$; other providers' ids may not. Deterministic, so ids still pair up. */
export function anthropicToolId(id: string) {
  const s = id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  return s || "tool";
}

function blocksOf(m: Native): Block[] {
  return typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? (m.content as Block[]) : [];
}

function textOf(blocks: Block[]) {
  return blocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n\n");
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return textOf(content as Block[]);
  return content == null ? "" : JSON.stringify(content);
}

/** One OpenAI-format message as Anthropic messages. */
function openaiToAnthropic(m: Native): Native[] {
  if (m.role === "tool") {
    const content = typeof m.content === "string" ? m.content : toolResultText(m.content);
    const isError = content.startsWith("ERROR: ");
    return [
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: anthropicToolId(String(m.tool_call_id ?? "")), content: isError ? content.slice(7) : content, is_error: isError }],
      },
    ];
  }
  const text = typeof m.content === "string" ? m.content : textOf(blocksOf(m));
  if (m.role === "assistant") {
    const blocks: Block[] = text ? [{ type: "text", text }] : [];
    for (const tc of (m.tool_calls as Array<{ id: string; function?: { name?: string; arguments?: string } }> | undefined) ?? []) {
      let input: unknown = {};
      try {
        input = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        input = { _unparsed_arguments: tc.function?.arguments };
      }
      blocks.push({ type: "tool_use", id: anthropicToolId(tc.id), name: tc.function?.name ?? "unknown", input: input ?? {} });
    }
    return [{ role: "assistant", content: blocks.length ? blocks : [{ type: "text", text: "(no reply)" }] }];
  }
  return [{ role: "user", content: [{ type: "text", text: text || "(empty message)" }] }];
}

/** One Anthropic-format message as OpenAI messages (tool results become tool messages, before any text). */
function anthropicToOpenai(m: Native): Native[] {
  const blocks = blocksOf(m);
  if (m.role === "assistant") {
    const calls = blocks
      .filter((b) => b.type === "tool_use")
      .map((b) => ({ id: String(b.id), type: "function", function: { name: String(b.name), arguments: JSON.stringify(b.input ?? {}) } }));
    const text = textOf(blocks);
    return [{ role: "assistant", content: text || (calls.length ? null : ""), ...(calls.length ? { tool_calls: calls } : {}) }];
  }
  const out: Native[] = blocks
    .filter((b) => b.type === "tool_result")
    .map((b) => {
      const content = toolResultText(b.content);
      return { role: "tool", tool_call_id: String(b.tool_use_id), content: b.is_error ? `ERROR: ${content}` : content };
    });
  const text = textOf(blocks);
  const images = imagesOf(blocks);
  if (images.length)
    out.push({ role: "user", content: [...images.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: text || "(see the image)" }] });
  else if (text || !out.length) out.push({ role: "user", content: text || "(empty message)" });
  return out;
}

/** Image blocks of an Anthropic message as data: URLs. */
function imagesOf(blocks: Block[]): string[] {
  return blocks
    .filter((b) => b.type === "image")
    .map((b) => b.source as { type?: string; media_type?: string; data?: string } | undefined)
    .filter((s) => s?.type === "base64" && s.data)
    .map((s) => `data:${s!.media_type};base64,${s!.data}`);
}

/** Tool ids in an Anthropic message made valid for Anthropic (unchanged, same object, when they already are). */
function withAnthropicToolIds(m: Native): Native {
  if (!Array.isArray(m.content)) return m;
  let changed = false;
  const content = (m.content as Block[]).map((b) => {
    const key = b.type === "tool_use" ? "id" : b.type === "tool_result" ? "tool_use_id" : null;
    if (!key) return b;
    const id = String(b[key] ?? "");
    const fixed = anthropicToolId(id);
    if (fixed === id) return b;
    changed = true;
    return { ...b, [key]: fixed };
  });
  return changed ? { ...m, content } : m;
}

/** The stored history in the format `target` expects; messages already in it are passed through (minus "_" notes). */
export function historyFor(stored: unknown[], target: HistoryFormat): Native[] {
  const out: Native[] = [];
  for (const raw of stored) {
    const m = raw as Native;
    const from = formatOf(m);
    if (from === target) out.push(target === "anthropic" ? withAnthropicToolIds(clean(m)) : clean(m));
    else out.push(...(target === "anthropic" ? openaiToAnthropic(clean(m)) : anthropicToOpenai(clean(m))));
  }
  return out;
}

/**
 * A stored Anthropic assistant message, ready for another provider or model: its thinking blocks (signed by the model
 * that wrote them, so another model may reject them) move to "_thinking", kept for display only. Null when unchanged.
 */
export function withoutThinking(m: unknown): Native | null {
  const n = m as Native;
  if (n.role !== "assistant" || formatOf(n) !== "anthropic") return null;
  const blocks = blocksOf(n);
  const thinking = blocks.filter((b) => b.type === "thinking" || b.type === "redacted_thinking");
  if (!thinking.length) return null;
  const rest = blocks.filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking");
  const text = thinking.map((b) => (typeof b.thinking === "string" ? b.thinking : "")).filter(Boolean).join("\n\n");
  const prev = typeof n._thinking === "string" ? n._thinking : "";
  return { ...n, content: rest.length ? rest : [{ type: "text", text: "(thinking only)" }], _thinking: [prev, text].filter(Boolean).join("\n\n") };
}

/** Display parts for a stored message in either format (the chat timeline). */
export function displayMessage(m: unknown): DisplayParts {
  const n = m as Native;
  const extra = typeof n._thinking === "string" ? n._thinking : "";
  if (formatOf(n) === "openai_compatible") {
    const text = typeof n.content === "string" ? n.content : textOf(blocksOf(n));
    return {
      role: n.role === "tool" ? "tool" : (n.role as "user" | "assistant"),
      text,
      thinking: extra,
      toolUseIds: ((n.tool_calls as Array<{ id: string }> | undefined) ?? []).map((t) => t.id),
    };
  }
  const blocks = blocksOf(n);
  const isToolResult = n.role === "user" && blocks.length > 0 && blocks.every((b) => b.type === "tool_result");
  const thinking = blocks.filter((b) => b.type === "thinking").map((b) => (b.thinking as string) ?? "");
  return {
    role: isToolResult ? "tool" : (n.role as "user" | "assistant"),
    text: (n.role === "assistant" ? withSources(blocks) : textOf(blocks)).replace(/^\(thinking only\)$/, ""),
    images: n.role === "user" ? imagesOf(blocks) : [],
    thinking: [extra, ...thinking].filter(Boolean).join("\n\n"),
    toolUseIds: blocks.filter((b) => b.type === "tool_use").map((b) => b.id as string),
  };
}

/** The reply's text, with the web pages it cited listed at the end. */
export function withSources(blocks: Block[]): string {
  // Cited answers arrive as many small text blocks: join them as written.
  const cited = blocks.some((b) => b.type === "text" && Array.isArray(b.citations));
  const text = blocks
    .filter((b) => b.type === "text")
    .map((b) => b.text as string)
    .join(cited ? "" : "\n\n");
  const seen = new Map<string, string>();
  for (const b of blocks) {
    for (const c of (Array.isArray(b.citations) ? b.citations : []) as Array<{ url?: string; title?: string }>) {
      if (c.url && !seen.has(c.url)) seen.set(c.url, (c.title || new URL(c.url).hostname).replace(/[[\]]/g, ""));
    }
  }
  if (!seen.size) return text;
  return `${text}\n\n**Sources**\n${[...seen].slice(0, 10).map(([url, title]) => `- [${title}](${url})`).join("\n")}`;
}

/** A user message the person wrote (or a report sent in their name), not tool results going back to the model. */
function isUserTurn(m: Native): boolean {
  return m.role === "user" && !blocksOf(m).some((b) => b.type === "tool_result");
}

function clipText(s: string, limit: number) {
  return s.length <= limit ? s : `${s.slice(0, Math.floor(limit * 0.4))}\n…[${s.length - limit} characters cut from an earlier step]…\n${s.slice(-Math.floor(limit * 0.6))}`;
}

/**
 * A long-running chat (the server technician keeps one per server) cut down to what the model needs: the last
 * `keep`-ish requests from the user, with earlier requests' command outputs shortened and their thinking set aside.
 * The current request (from its user message on) is untouched, so its prefix stays the same between steps and stays
 * cached. The window moves in blocks of `keep` requests, so it changes only every few requests.
 */
export function leanHistory(stored: unknown[], { keep = 6, outputLimit = 1500 } = {}): unknown[] {
  const msgs = stored as Native[];
  const turns = msgs.map((m, i) => (isUserTurn(m) ? i : -1)).filter((i) => i >= 0);
  if (!turns.length) return stored;
  const n = turns.length;
  const firstTurn = n <= 2 * keep ? 0 : (Math.floor((n - 1) / keep) - 1) * keep;
  const start = turns[firstTurn]!;
  const current = turns[n - 1]!;
  return msgs.slice(start).map((m, j) => {
    if (start + j >= current) return m;
    const lean = (withoutThinking(m) ?? m) as Native;
    if (lean.role === "tool" && typeof lean.content === "string") return { ...lean, content: clipText(lean.content, outputLimit) };
    if (lean.role === "user" && Array.isArray(lean.content))
      return {
        ...lean,
        content: (lean.content as Block[]).map((b) => {
          if (b.type !== "tool_result") return b;
          if (typeof b.content === "string") return { ...b, content: clipText(b.content, outputLimit) };
          if (Array.isArray(b.content))
            return { ...b, content: (b.content as Block[]).map((c) => (c.type === "text" && typeof c.text === "string" ? { ...c, text: clipText(c.text, outputLimit) } : c)) };
          return b;
        }),
      };
    return lean;
  });
}
