import "server-only";
import { splitEffort, withEffort } from "@/lib/effort";
import { asc, eq } from "drizzle-orm";
import { timingSafeEqual } from "node:crypto";
import { db, schema } from "./db";
import { ApiError } from "./http";
import { env } from "./env";
import { getSecret } from "./secrets";
import { githubToken } from "./github";
import { listApiConnections } from "./api-connections";
import { openUserConnectors } from "./mcp";
import { historyFor, withoutThinking } from "./agent/history";
import { displayFor, makeProvider, type ProviderKind } from "./agent/providers";
import { apiTools, githubTools, mcpTools, mediaTools, memoryTools, skillTools, webpageTools, type ToolSpec } from "./agent/tools";
import { browserTools } from "./agent/browser";
import { lazyUserEnvironment } from "./user-env";
import { GatewayClient } from "./gateway-client";
import { mediaSources } from "./media";

/**
 * The bridge the team bot (apps/team-bot) uses to reach a user's RelayDock models and connections.
 * The team bot sends the shared secret and the user's id; nothing here is reachable without the secret.
 */
export async function teamBotUser(req: Request): Promise<string> {
  const secret = env.teamBot?.secret;
  if (!secret) throw new ApiError(404, "Team bot is not set up");
  const supplied = Buffer.from((req.headers.get("authorization") ?? "").replace(/^Bearer /, ""));
  const want = Buffer.from(secret);
  if (supplied.length !== want.length || !timingSafeEqual(supplied, want)) throw new ApiError(401, "Not authorized");
  const userId = req.headers.get("x-relaydock-user") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(userId)) throw new ApiError(400, "Missing user");
  const [u] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId));
  if (!u) throw new ApiError(404, "Unknown user");
  return u.id;
}

type ProviderRow = typeof schema.providerConfigs.$inferSelect;

/** The model for a team call: null = the user's default; "<provider id>/<model>"; or a model name any of their APIs offers. */
export async function pickModel(userId: string, ref: string | null | undefined): Promise<{ pc: ProviderRow; model: string }> {
  const rows = await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.userId, userId)).orderBy(asc(schema.providerConfigs.createdAt));
  if (!rows.length) throw new ApiError(400, "No AI model is connected in RelayDock yet: add one in Settings → Models.");
  const fallback = rows.find((p) => p.isDefault) ?? rows[0]!;
  const want = (ref ?? "").trim();
  if (!want) return { pc: fallback, model: fallback.model };
  const slash = want.indexOf("/");
  if (slash > 0) {
    const byId = rows.find((p) => p.id === want.slice(0, slash));
    if (byId) return { pc: byId, model: want.slice(slash + 1) || byId.model };
  }
  const byModel = rows.find((p) => p.model === want) ?? rows.find((p) => ((p as { models?: string[] }).models ?? []).includes(want));
  if (!byModel) throw new ApiError(400, `No RelayDock API offers the model ${want}. Connected: ${rows.map((p) => p.model).join(", ")}`);
  return { pc: byModel, model: want };
}

interface NeutralCall { id: string; name: string; arguments?: Record<string, unknown> }
interface NeutralResult { call_id: string; name: string; content: string; is_error?: boolean }
interface NeutralRaw { key?: string; assistant?: Record<string, unknown> }
export interface NeutralMessage {
  role: "user" | "assistant" | "tool";
  text?: string;
  tool_calls?: NeutralCall[];
  tool_results?: NeutralResult[];
  raw?: NeutralRaw | null;
  /** Photos the owner attached to a user message. */
  images?: { media_type: string; data: string }[];
}

const PHOTO_TYPE = /^image\/(jpeg|png|gif|webp)$/;

/** Provider-neutral messages → the provider's native history. Native turns from the same model are replayed as-is. */
export function nativeHistory(messages: NeutralMessage[], kind: ProviderKind, key: string) {
  const stored: unknown[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const photos = (m.images ?? []).filter((i) => PHOTO_TYPE.test(i.media_type) && typeof i.data === "string").slice(0, 4);
      stored.push(
        photos.length
          ? {
              role: "user",
              content: [
                ...photos.map((i) => ({ type: "image", source: { type: "base64", media_type: i.media_type, data: i.data } })),
                { type: "text", text: m.text || "(see the photo)" },
              ],
            }
          : { role: "user", content: m.text || "(empty)" },
      );
    }
    else if (m.role === "tool") {
      for (const r of m.tool_results ?? [])
        stored.push({ role: "tool", tool_call_id: r.call_id, content: r.is_error ? `ERROR: ${r.content}` : r.content });
    } else if (m.raw?.assistant) {
      stored.push(m.raw.key === key ? m.raw.assistant : (withoutThinking(m.raw.assistant) ?? m.raw.assistant));
    } else {
      const a: Record<string, unknown> = { role: "assistant", content: m.text || null };
      if (m.tool_calls?.length)
        a.tool_calls = m.tool_calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) } }));
      stored.push(a);
    }
  }
  return historyFor(stored, kind === "anthropic" ? "anthropic" : "openai_compatible");
}

/** One model turn for the team bot, with the user's own RelayDock model. */
export async function teamComplete(
  userId: string,
  b: { model?: string | null; system: string; messages: NeutralMessage[]; tools: { name: string; description: string; parameters: Record<string, unknown> }[] },
  /** Called with each piece of the reply as the model writes it. */
  onText?: (text: string) => void,
) {
  // The team bot adds "?effort=high" to the model it asks for when the owner picked an effort for that chat.
  const { ref, effort } = splitEffort(b.model);
  const { pc, model } = await pickModel(userId, ref);
  const kind = pc.kind as ProviderKind;
  const key = `${pc.id}/${model}`;
  const provider = makeProvider(kind, {
    apiKey: pc.secretId ? await getSecret(userId, pc.secretId) : "",
    baseUrl: pc.baseUrl,
    model,
    options: withEffort(pc.options as Record<string, unknown>, effort),
  });
  const turn = await provider.runTurn({
    system: b.system,
    history: nativeHistory(b.messages, kind, key),
    tools: b.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })),
    signal: AbortSignal.timeout(10 * 60_000),
    emit: (e) => {
      if (onText && e.type === "text_delta") onText(e.text);
    },
  });
  const text = displayFor(kind)(turn.assistant).text;
  if (turn.stop === "refusal") return { ok: false as const, error: turn.stopDetail ?? "The model refused this request." };
  return {
    ok: true as const,
    text,
    stop: turn.stop === "tool_use" ? "tool_use" : turn.stop === "max_tokens" ? "max_tokens" : "end_turn",
    tool_calls: turn.toolCalls.map((c) => ({
      id: c.id,
      name: c.name,
      arguments: c.input && typeof c.input === "object" ? (c.input as Record<string, unknown>) : {},
    })),
    raw: { key, assistant: turn.assistant },
    model: { provider: pc.label, model },
  };
}

/**
 * Everything the RelayDock chat can use, as tools for the team: connected APIs, MCP connectors, GitHub, the skills
 * library, a real browser, the user's memory notes, reading web pages, and making images and videos. Call close() when done.
 */
export async function teamTools(userId: string): Promise<{ tools: ToolSpec[]; close: () => Promise<void> }> {
  const tools: ToolSpec[] = [];
  tools.push(...apiTools(userId, await listApiConnections(userId, true)));
  const gh = await githubToken(userId);
  if (gh) tools.push(...githubTools(gh));
  const env = lazyUserEnvironment(userId);
  tools.push(teamSkillTool(env));
  tools.push(...browserTools(env, { userId, threadId: null, session: `team-${userId.slice(0, 8)}` }));
  tools.push(...memoryTools(userId), ...webpageTools());
  for (const t of mediaTools(userId, null, await mediaSources(userId).catch(() => []))) tools.push(teamMedia(t));
  const mcp = await openUserConnectors(userId);
  tools.push(...mcpTools(mcp.connections));
  return { tools, close: async () => void (await mcp.close().catch(() => {})) };
}

/** use_skill through one of the user's project environments (where the skills live). */
function teamSkillTool(env: ReturnType<typeof lazyUserEnvironment>): ToolSpec {
  const base = skillTools({ projectId: "", envId: "", gateway: null as unknown as GatewayClient })[0]!;
  return {
    ...base,
    run: async (input, ctx) => {
      const target = await env();
      if (typeof target === "string") return { content: target, isError: true };
      return skillTools(target)[0]!.run(input, ctx);
    },
  };
}

/** Images and videos the team makes: tell the bot to pass the media line on, so the Team chat shows the result. */
function teamMedia(t: ToolSpec): ToolSpec {
  return {
    ...t,
    run: async (input, ctx) => {
      const out = await t.run(input, ctx);
      if (out.isError) return out;
      return { ...out, content: `${out.content}\nPut each [media …] line above in your reply exactly as written: the owner's Team chat shows it as the picture or video.` };
    },
  };
}

/** A tool's risk for a sample input (its classifier may need a valid input). */
export function riskHint(t: ToolSpec): string {
  try {
    return t.classify({}).risk;
  } catch {
    return "write";
  }
}
