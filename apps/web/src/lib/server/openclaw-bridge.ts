import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { timingSafeEqual } from "node:crypto";
import { isEffort } from "@/lib/effort";
import { db, schema } from "./db";
import { ApiError } from "./http";
import { env } from "./env";
import type { NeutralMessage } from "./team-bridge";

/**
 * The OpenClaw agent that runs beside RelayDock (the "openclaw" service) thinks with the owner's RelayDock model:
 * it calls an OpenAI-compatible endpoint here (/api/openclaw/v1) with a key shared only with that container.
 * The model keys never leave RelayDock.
 */
export async function openclawOwner(req: Request): Promise<string> {
  const secret = env.openclaw?.secret;
  if (!secret) throw new ApiError(404, "OpenClaw is not set up");
  const supplied = Buffer.from((req.headers.get("authorization") ?? "").replace(/^Bearer /, ""));
  const want = Buffer.from(secret);
  if (supplied.length !== want.length || !timingSafeEqual(supplied, want)) throw new ApiError(401, "Not authorized");
  const [owner] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(eq(schema.users.isOwner, true)))
    .orderBy(asc(schema.users.createdAt))
    .limit(1);
  if (!owner) throw new ApiError(409, "RelayDock has no owner account yet");
  return owner.id;
}

type Part = { type?: string; text?: string; image_url?: string | { url?: string } };
export interface OpenAIMessage {
  role: string;
  content?: string | Part[] | null;
  tool_calls?: { id: string; type?: string; function: { name: string; arguments?: string } }[];
  tool_call_id?: string;
  name?: string;
}

/**
 * The model's own assistant turns (with their thinking), by tool call id. OpenAI-style history drops them, but
 * Claude needs its thinking back while it's in the middle of using tools.
 */
const rawByCall = new Map<string, NeutralMessage["raw"]>();
export function rememberTurn(callIds: string[], raw: NeutralMessage["raw"]) {
  for (const id of callIds) {
    rawByCall.set(id, raw);
    if (rawByCall.size > 2000) rawByCall.delete(rawByCall.keys().next().value!);
  }
}

function textOf(c: OpenAIMessage["content"]): string {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c
    .map((p) => (typeof p?.text === "string" ? p.text : ""))
    .filter(Boolean)
    .join("\n");
}

const DATA_URL = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/;

/** OpenAI chat messages → RelayDock's provider-neutral messages and a system prompt. */
export function fromOpenAI(messages: OpenAIMessage[]): { system: string; messages: NeutralMessage[] } {
  const system: string[] = [];
  const out: NeutralMessage[] = [];
  const names = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "system" || m.role === "developer") {
      const t = textOf(m.content);
      if (t) system.push(t);
    } else if (m.role === "user") {
      const images: { media_type: string; data: string }[] = [];
      const links: string[] = [];
      if (Array.isArray(m.content))
        for (const p of m.content) {
          if (p?.type !== "image_url") continue;
          const url = typeof p.image_url === "string" ? p.image_url : (p.image_url?.url ?? "");
          const d = DATA_URL.exec(url);
          if (d && images.length < 4) images.push({ media_type: d[1]!, data: d[2]!.replace(/\s/g, "") });
          else if (url && !url.startsWith("data:")) links.push(url);
        }
      const text = [textOf(m.content), ...links.map((u) => `(image: ${u})`)].filter(Boolean).join("\n");
      out.push({ role: "user", text, ...(images.length ? { images } : {}) });
    } else if (m.role === "assistant") {
      const calls = (m.tool_calls ?? []).map((c) => {
        names.set(c.id, c.function.name);
        let args: Record<string, unknown> = {};
        try {
          const v = JSON.parse(c.function.arguments || "{}");
          if (v && typeof v === "object" && !Array.isArray(v)) args = v;
        } catch {
          /* keep {} */
        }
        return { id: c.id, name: c.function.name, arguments: args };
      });
      const raw = calls.length ? rawByCall.get(calls[0]!.id) : undefined;
      out.push({ role: "assistant", text: textOf(m.content), ...(calls.length ? { tool_calls: calls } : {}), raw: raw ?? null });
    } else if (m.role === "tool") {
      const result = { call_id: m.tool_call_id ?? "", name: names.get(m.tool_call_id ?? "") ?? m.name ?? "tool", content: textOf(m.content) || "(no output)" };
      const last = out[out.length - 1];
      if (last?.role === "tool") last.tool_results!.push(result);
      else out.push({ role: "tool", tool_results: [result] });
    }
  }
  return { system: system.join("\n\n"), messages: out };
}

/** OpenClaw's model id → RelayDock's model reference: "default" is the owner's default model. */
export function modelRef(model: unknown, reasoningEffort: unknown): string | null {
  const m = typeof model === "string" ? model.replace(/^relaydock\//, "") : "";
  const ref = !m || m === "default" ? "" : m;
  const effort = isEffort(reasoningEffort) ? reasoningEffort : reasoningEffort === "minimal" ? "low" : null;
  return effort ? `${ref}?effort=${effort}` : ref || null;
}
