import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { RunEvent, ThreadStatus, ToolCallStatus } from "@/lib/events";
import { db, schema } from "../db";
import { getSecret } from "../secrets";
import { ApiError } from "../http";
import { GatewayClient } from "../gateway-client";
import { githubToken as loadGithubToken } from "../github";
import { openUserConnectors } from "../mcp";
import { abortRun, publish, setAbort } from "./bus";
import { makeProvider, type ProviderKind } from "./providers";
import type { Provider, ToolResultPayload } from "./providers/types";
import { isStudioImage } from "./skills";
import { apiTools, environmentTools, githubTools, mcpTools, serverTools, skillTools, type ToolSpec } from "./tools";
import { listApiConnections } from "../api-connections";
import { toolCallView } from "./timeline";

const MAX_TURNS_PER_RUN = 60;

type ThreadRow = typeof schema.threads.$inferSelect;

async function setStatus(threadId: string, status: ThreadStatus, error: string | null = null) {
  await db.update(schema.threads).set({ status, lastError: error, updatedAt: new Date() }).where(eq(schema.threads.id, threadId));
  publish(threadId, { type: "status", status, error });
}

/** Atomically move a thread from one of `from` into `running`; false if someone else holds it. */
async function claim(threadId: string, userId: string, from: ThreadStatus[]): Promise<ThreadRow | null> {
  const [row] = await db
    .update(schema.threads)
    .set({ status: "running", lastError: null, updatedAt: new Date() })
    .where(and(eq(schema.threads.id, threadId), eq(schema.threads.userId, userId), inArray(schema.threads.status, from)))
    .returning();
  return row ?? null;
}

async function appendMessage(threadId: string, native: Record<string, unknown>) {
  const [row] = await db
    .insert(schema.messages)
    .values({
      threadId,
      role: String(native.role),
      native,
      seq: sql`(select coalesce(max(seq), 0) + 1 from ${schema.messages} where thread_id = ${threadId})`,
    })
    .returning({ id: schema.messages.id });
  return row!.id;
}

async function loadHistory(threadId: string) {
  const rows = await db
    .select({ native: schema.messages.native })
    .from(schema.messages)
    .where(eq(schema.messages.threadId, threadId))
    .orderBy(asc(schema.messages.seq));
  return rows.map((r) => r.native);
}

function systemPrompt(opts: {
  project: { name: string; repoUrl: string | null; repoDir: string | null; image: string | null } | null;
  github: boolean;
  mcp: string[];
  apis: Array<{ name: string; description: string }>;
  server: { label: string; mode: "ask" | "auto" | "off"; hostExec: boolean } | null;
}) {
  const lines = [
    "You are RelayDock, an AI coding and workspace assistant. The user is usually on an iPhone, so keep replies concise and well-structured; use short code blocks.",
    "",
    "How actions work:",
    "- Read-only tools run immediately. Tools that write files, run non-read-only commands, push code, or change external systems pause for the user's approval in the app.",
    "- If the user denies an action, do not retry it unchanged. Explain the alternative or ask what they want.",
    "- Prefer small, reviewable steps. Before destructive operations, explain why they are needed.",
    "- Never print, echo or try to read secrets or tokens. Credentials are injected by the platform when needed.",
  ];
  if (opts.server) {
    lines.push(
      "",
      `You are the server technician for "${opts.server.label}", the VPS that runs RelayDock and its project environments.`,
      "Your job: find the cause of problems (services down, HTTPS/certificate errors, disk, memory, Docker, DNS, firewall) and fix them safely.",
      "Work like a careful on-call engineer: look first (status, logs, config), explain the cause in one or two sentences, then make the smallest fix and check that it worked.",
      "Back up a config file before editing it (cp file file.bak.$(date +%s)). Never delete data volumes, databases or other apps' files. Prefer reloads over restarts.",
      "RelayDock itself lives in /opt/relaydock (compose files in deploy/hostinger, run `./technician.sh status` there for the watchdog's report). Other apps on the server are not yours to change unless the user asks.",
      opts.server.hostExec
        ? opts.server.mode === "auto"
          ? "server_run_command runs commands as root straight away; destructive ones still wait for the user's approval."
          : "server_run_command runs read-only commands straight away; changes wait for the user's approval, so batch a fix into one clear command."
        : "Server commands are not available: the gateway runs without RD_HOST_EXEC=1 or the technician is turned off. Say so and explain how to enable it (Settings → Technician).",
      "If the cause isn't clear from the server, look it up: read connected API docs (api_docs) and use the provider APIs the user connected.",
    );
  }
  if (opts.project) {
    lines.push(
      "",
      `Active project: "${opts.project.name}". It has an isolated Docker environment; the workspace is /workspace (paths are relative to it).`,
      opts.project.repoUrl ? `Repository: ${opts.project.repoUrl} cloned at /workspace/${opts.project.repoDir ?? ""}.` : "No repository cloned yet.",
    );
    if (opts.project.image?.includes("workspace-mobile"))
      lines.push(
        "This environment builds phone apps: Node 24, JDK 21, the Android SDK, and the Capacitor and Expo (eas) CLIs are installed. Read /opt/relaydock/MOBILE.md before starting.",
        "Android APKs build right here (Capacitor or Expo prebuild + ./gradlew assembleDebug). iOS can only be compiled on macOS: prepare the ios/ project here, then build it with a GitHub Actions macos job or `eas build -p ios`, and tell the user so.",
      );
    if (isStudioImage(opts.project.image))
      lines.push(
        "This is a video & marketing studio: ffmpeg, Chromium, HyperFrames (HTML to MP4), reanimate (clone animations frame by frame), bun, Agent Reach (read-only web, YouTube transcripts, Reddit, GitHub...) and 50+ skills are installed. Read /opt/relaydock/STUDIO.md first.",
        "Before video, animation or marketing work, call use_skill without a name for the list, then load the matching skill and follow it. Keep telemetry off, never sign in to cloud services or upload the user's media unless they ask, and mark guesses as inference.",
      );
  } else if (!opts.server) {
    lines.push("", "No project environment is attached to this chat, so file and command tools are unavailable. Suggest creating a project if the user needs one.");
  }
  if (opts.github) lines.push("GitHub is connected: you can list repos, read files, push branches, and open pull requests/issues (with approval).");
  if (opts.mcp.length) lines.push(`Connected MCP connectors: ${opts.mcp.join(", ")}.`);
  if (opts.apis.length) {
    lines.push("", "Connected APIs (use api_docs to read their documentation, then api_request; keys are added for you):");
    for (const a of opts.apis) lines.push(`- ${a.name}${a.description ? `: ${a.description}` : ""}`);
  }
  return lines.join("\n");
}

interface RunContext {
  thread: ThreadRow;
  provider: Provider;
  tools: Map<string, ToolSpec>;
  system: string;
  signal: AbortSignal;
  emit: (e: RunEvent) => void;
  close: () => Promise<unknown>;
}

async function buildContext(thread: ThreadRow, signal: AbortSignal): Promise<RunContext> {
  const emit = (e: RunEvent) => publish(thread.id, e);
  if (!thread.providerConfigId) throw new ApiError(400, "This chat's model provider was deleted. Start a new chat.");
  const [pc] = await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.id, thread.providerConfigId));
  if (!pc) throw new ApiError(400, "Model provider not found");
  const provider = makeProvider(pc.kind as ProviderKind, {
    apiKey: pc.secretId ? await getSecret(thread.userId, pc.secretId) : "",
    baseUrl: pc.baseUrl,
    model: pc.model,
    options: pc.options,
  });

  const ghToken = await loadGithubToken(thread.userId);
  const specs: ToolSpec[] = [];
  let project: typeof schema.projects.$inferSelect | undefined;
  if (thread.projectId) {
    [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, thread.projectId));
    if (project?.gatewayId) {
      const gateway = await GatewayClient.forGateway(thread.userId, project.gatewayId);
      const env = { projectId: project.id, envId: project.envId, gateway };
      specs.push(...environmentTools(env, ghToken));
      if (isStudioImage(project.image)) specs.push(...skillTools(env));
    }
  }
  let server: { label: string; mode: "ask" | "auto" | "off"; hostExec: boolean } | null = null;
  if (thread.kind === "technician" && thread.gatewayId) {
    const [gw] = await db.select().from(schema.gateways).where(and(eq(schema.gateways.id, thread.gatewayId), eq(schema.gateways.userId, thread.userId)));
    if (gw) {
      const gateway = await GatewayClient.forGateway(thread.userId, gw.id);
      const hostExec = gw.technicianMode !== "off" && (await gateway.hostInfo()).hostExec;
      server = { label: gw.label, mode: gw.technicianMode, hostExec };
      if (hostExec) specs.push(...serverTools(gateway, gw.technicianMode === "auto" ? "auto" : "ask", gw.label));
    }
  }
  if (ghToken) specs.push(...githubTools(ghToken));
  const apis = await listApiConnections(thread.userId, true);
  specs.push(...apiTools(thread.userId, apis));
  const mcp = await openUserConnectors(thread.userId);
  for (const e of mcp.errors) emit({ type: "notice", text: `MCP connector unavailable — ${e}` });
  specs.push(...mcpTools(mcp.connections));
  specs.sort((a, b) => a.name.localeCompare(b.name));

  return {
    thread,
    provider,
    tools: new Map(specs.map((s) => [s.name, s])),
    system: systemPrompt({
      project: project ? { name: project.name, repoUrl: project.repoUrl, repoDir: project.repoDir, image: project.image } : null,
      github: !!ghToken,
      mcp: mcp.connections.map((c) => c.connectorName),
      apis: apis.map((a) => ({ name: a.name, description: a.description })),
      server,
    }),
    signal,
    emit,
    close: mcp.close,
  };
}

async function updateCall(id: string, patch: Partial<typeof schema.toolCalls.$inferInsert>) {
  const [row] = await db.update(schema.toolCalls).set(patch).where(eq(schema.toolCalls.id, id)).returning();
  return row!;
}

async function emitCall(ctx: Pick<RunContext, "emit">, row: typeof schema.toolCalls.$inferSelect) {
  ctx.emit({ type: "tool_call", call: await toolCallView(row) });
}

/**
 * Execute approved calls for an assistant message and append the tool results.
 * Returns "paused" while any call still awaits a decision.
 */
async function settleToolRound(ctx: RunContext, messageId: string): Promise<"paused" | "continue"> {
  const calls = await db
    .select()
    .from(schema.toolCalls)
    .where(eq(schema.toolCalls.messageId, messageId))
    .orderBy(asc(schema.toolCalls.position));

  for (const call of calls) {
    if (call.status !== "approved") continue;
    if (ctx.signal.aborted) break;
    const spec = ctx.tools.get(call.name);
    let row = await updateCall(call.id, { status: "running" });
    await emitCall(ctx, row);
    let status: ToolCallStatus = "succeeded";
    let result: string;
    let isError = false;
    try {
      if (!spec) throw new Error(`Tool ${call.name} is no longer available`);
      const out = await spec.run(call.input, { userId: ctx.thread.userId, toolCallId: call.id, signal: ctx.signal, emit: ctx.emit });
      result = out.content;
      isError = !!out.isError;
      if (isError) status = "failed";
    } catch (e) {
      status = "failed";
      isError = true;
      result = ctx.signal.aborted ? "Cancelled by user" : `Tool error: ${(e as Error).message}`;
    }
    row = await updateCall(call.id, { status, result, isError, finishedAt: new Date() });
    await emitCall(ctx, row);
  }

  if (ctx.signal.aborted) return "paused";
  const fresh = await db.select().from(schema.toolCalls).where(eq(schema.toolCalls.messageId, messageId)).orderBy(asc(schema.toolCalls.position));
  if (fresh.some((c) => c.status === "pending_approval" || c.status === "approved" || c.status === "running")) return "paused";

  const results: ToolResultPayload[] = fresh.map((c) => ({
    id: c.toolUseId,
    name: c.name,
    content: c.status === "denied" ? `The user denied this action.${c.result ? ` Note: ${c.result}` : ""}` : (c.result ?? ""),
    isError: c.status !== "succeeded",
  }));
  for (const m of ctx.provider.toolResultMessages(results)) await appendMessage(ctx.thread.id, m);
  return "continue";
}

async function lastAssistantWithCalls(threadId: string) {
  const [last] = await db
    .select({ id: schema.messages.id, role: schema.messages.role })
    .from(schema.messages)
    .where(eq(schema.messages.threadId, threadId))
    .orderBy(desc(schema.messages.seq))
    .limit(1);
  if (!last || last.role !== "assistant") return null;
  const [hasCalls] = await db.select({ id: schema.toolCalls.id }).from(schema.toolCalls).where(eq(schema.toolCalls.messageId, last.id)).limit(1);
  return hasCalls ? last.id : null;
}

/**
 * If the last assistant turn has tool calls without results (cancelled run, or a new
 * message sent instead of answering approvals), deny the open ones and append results
 * so the provider history stays valid.
 */
async function closeDanglingCalls(ctx: RunContext, note: string) {
  const msgId = await lastAssistantWithCalls(ctx.thread.id);
  if (!msgId) return;
  await db
    .update(schema.toolCalls)
    .set({ status: "denied", result: note, decidedAt: new Date() })
    .where(and(eq(schema.toolCalls.messageId, msgId), inArray(schema.toolCalls.status, ["pending_approval", "approved", "running"])));
  await settleToolRound(ctx, msgId);
}

async function loop(ctx: RunContext, resumeMessageId: string | null) {
  if (resumeMessageId && (await settleToolRound(ctx, resumeMessageId)) === "paused") {
    if (!ctx.signal.aborted) return setStatus(ctx.thread.id, "awaiting_approval");
  }
  for (let turn = 0; turn < MAX_TURNS_PER_RUN && !ctx.signal.aborted; turn++) {
    ctx.emit({ type: "turn_start" });
    const result = await ctx.provider.runTurn({
      system: ctx.system,
      history: await loadHistory(ctx.thread.id),
      tools: [...ctx.tools.values()].map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
      signal: ctx.signal,
      emit: ctx.emit,
    });
    const messageId = await appendMessage(ctx.thread.id, result.assistant);

    if (result.stop === "refusal") ctx.emit({ type: "notice", text: result.stopDetail ?? "The model declined this request." });
    if (result.stop === "max_tokens" && !result.toolCalls.length) ctx.emit({ type: "notice", text: "Response hit the output token limit." });

    // Record tool calls with their risk classification.
    let position = 0;
    for (const tc of result.toolCalls) {
      const spec = ctx.tools.get(tc.name);
      let inputError = tc.parseError ?? null;
      let input = tc.input;
      if (!inputError && !spec) inputError = `Unknown tool: ${tc.name}`;
      if (!inputError && spec) {
        const v = spec.validate(tc.input);
        if (v.ok) input = v.value;
        else inputError = `INVALID_INPUT: ${v.error}`;
      }
      const cls = spec && !inputError ? spec.classify(input) : { risk: "write" as const, reason: null, autoApprove: false };
      const status: ToolCallStatus = inputError ? "failed" : cls.autoApprove ? "approved" : "pending_approval";
      const [row] = await db
        .insert(schema.toolCalls)
        .values({
          threadId: ctx.thread.id,
          messageId,
          toolUseId: tc.id,
          position: position++,
          name: tc.name,
          input: input ?? {},
          inputError,
          risk: cls.risk,
          reason: cls.reason,
          status,
          result: inputError,
          isError: !!inputError,
        })
        .returning();
      await emitCall(ctx, row!);
    }
    ctx.emit({ type: "message_saved" });

    if (result.stop === "pause") continue;
    if (!result.toolCalls.length) return setStatus(ctx.thread.id, "idle");
    if ((await settleToolRound(ctx, messageId)) === "paused") {
      if (ctx.signal.aborted) return;
      return setStatus(ctx.thread.id, "awaiting_approval");
    }
  }
  if (!ctx.signal.aborted) {
    ctx.emit({ type: "notice", text: `Stopped after ${MAX_TURNS_PER_RUN} steps. Send a message to continue.` });
    await setStatus(ctx.thread.id, "idle");
  }
}

function launch(thread: ThreadRow, body: (ctx: RunContext) => Promise<void>) {
  const ac = new AbortController();
  setAbort(thread.id, ac);
  publish(thread.id, { type: "status", status: "running" });
  void (async () => {
    let ctx: RunContext | null = null;
    try {
      ctx = await buildContext(thread, ac.signal);
      await body(ctx);
      if (ac.signal.aborted) {
        if (ctx) await closeDanglingCalls(ctx, "Cancelled by user").catch(() => {});
        await setStatus(thread.id, "idle", "Cancelled");
      }
    } catch (err) {
      const msg = ac.signal.aborted ? "Cancelled" : err instanceof Error ? err.message : String(err);
      console.error(`[run ${thread.id}]`, err);
      if (ctx) await closeDanglingCalls(ctx, "Run failed before this action completed").catch(() => {});
      await setStatus(thread.id, ac.signal.aborted ? "idle" : "error", msg);
    } finally {
      setAbort(thread.id, null);
      await ctx?.close().catch(() => {});
    }
  })();
}

/** Start a run with a new user message. Pending approvals are treated as denied. */
export async function startRun(userId: string, threadId: string, text: string) {
  const thread = await claim(threadId, userId, ["idle", "error", "awaiting_approval"]);
  if (!thread) throw new ApiError(409, "This chat is already running");
  if (thread.title === "New chat") {
    const title = text.replace(/\s+/g, " ").trim().slice(0, 60);
    await db.update(schema.threads).set({ title }).where(eq(schema.threads.id, threadId));
  }
  launch(thread, async (ctx) => {
    await closeDanglingCalls(ctx, "The user sent a new message instead of approving this action.");
    await appendMessage(threadId, ctx.provider.userMessage(text));
    ctx.emit({ type: "message_saved" });
    await loop(ctx, null);
  });
}

/** Record an approval decision; resumes the run once every pending call is decided. */
export async function decideToolCall(userId: string, toolCallId: string, approve: boolean, note?: string) {
  const [call] = await db
    .select({ tc: schema.toolCalls, thread: schema.threads })
    .from(schema.toolCalls)
    .innerJoin(schema.threads, eq(schema.threads.id, schema.toolCalls.threadId))
    .where(and(eq(schema.toolCalls.id, toolCallId), eq(schema.threads.userId, userId)));
  if (!call) throw new ApiError(404, "Tool call not found");
  const [updated] = await db
    .update(schema.toolCalls)
    .set({ status: approve ? "approved" : "denied", result: approve ? null : (note ?? null), decidedAt: new Date() })
    .where(and(eq(schema.toolCalls.id, toolCallId), eq(schema.toolCalls.status, "pending_approval")))
    .returning();
  if (!updated) throw new ApiError(409, "This action was already decided");
  publish(call.thread.id, { type: "tool_call", call: await toolCallView(updated) });

  const [pending] = await db
    .select({ id: schema.toolCalls.id })
    .from(schema.toolCalls)
    .where(and(eq(schema.toolCalls.messageId, updated.messageId), eq(schema.toolCalls.status, "pending_approval")))
    .limit(1);
  if (pending) return { resumed: false };

  const thread = await claim(call.thread.id, userId, ["awaiting_approval"]);
  if (!thread) return { resumed: false };
  launch(thread, (ctx) => loop(ctx, updated.messageId));
  return { resumed: true };
}

export function cancelRun(threadId: string) {
  return abortRun(threadId);
}
