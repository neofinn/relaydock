import { isChatModel } from "@/lib/models";
import { mediaSources } from "../media";
import { listMemories } from "../memory";
import { webToolsAvailable } from "./providers/anthropic";
import "server-only";
import { secretEnv } from "../user-secrets";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { QueuedView, RunEvent, ThreadStatus, ToolCallStatus } from "@/lib/events";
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
import { browserTools } from "./browser";
import { technicianTools } from "./technician-tools";
import { lazyUserEnvironment } from "../user-env";
import { autoApproveWrites } from "./auto-approve";
import { apiTools, environmentTools, mediaTools, memoryTools, webpageTools, githubTools, mcpTools, serverTools, skillTools, secretTools, type ToolSpec } from "./tools";
import { listApiConnections } from "../api-connections";
import { toolCallView } from "./timeline";
import { historyFor, leanHistory, withoutThinking } from "./history";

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

/** The chat's history in the running provider's format (earlier messages may come from another provider). */
async function loadHistory(threadId: string, kind: ProviderKind, lean = false) {
  const rows = await db
    .select({ native: schema.messages.native })
    .from(schema.messages)
    .where(eq(schema.messages.threadId, threadId))
    .orderBy(asc(schema.messages.seq));
  const stored = rows.map((r) => r.native);
  // The technician keeps one chat per server for good: send its recent requests only (its notebook holds the rest).
  return historyFor(lean ? leanHistory(stored) : stored, kind);
}

type ProviderRow = typeof schema.providerConfigs.$inferSelect;

/**
 * Move a chat to another model provider, keeping its whole history. Thinking blocks are signed by the model that
 * wrote them, so they are set aside (still shown in the chat) rather than sent to a different model.
 */
async function moveThread(threadId: string, from: { providerConfigId: string | null; model: string | null }, pc: ProviderRow, model: string | null = null) {
  await db.update(schema.threads).set({ providerConfigId: pc.id, providerKind: pc.kind, model }).where(eq(schema.threads.id, threadId));
  if (from.providerConfigId === pc.id && (from.model ?? pc.model) === (model ?? pc.model)) return;
  const rows = await db.select({ id: schema.messages.id, native: schema.messages.native }).from(schema.messages).where(eq(schema.messages.threadId, threadId));
  for (const r of rows) {
    const next = withoutThinking(r.native);
    if (next) await db.update(schema.messages).set({ native: next }).where(eq(schema.messages.id, r.id));
  }
}

/** The user's model for a chat whose own provider is gone: the default one, else the first. */
async function fallbackProvider(userId: string) {
  const rows = await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.userId, userId)).orderBy(asc(schema.providerConfigs.createdAt));
  return rows.find((p) => p.isDefault) ?? rows[0] ?? null;
}

/**
 * Switch a chat (not while it runs) to another of the user's model providers, or another model of the same provider.
 * `model` null (or the provider's default) means the provider's default model.
 */
export async function switchThreadProvider(userId: string, threadId: string, providerConfigId: string, model?: string | null) {
  const [thread] = await db.select().from(schema.threads).where(and(eq(schema.threads.id, threadId), eq(schema.threads.userId, userId)));
  if (!thread) throw new ApiError(404, "Chat not found");
  if (thread.status === "running") throw new ApiError(409, "Wait for this chat to finish (or stop it) before changing the model");
  const [pc] = await db
    .select()
    .from(schema.providerConfigs)
    .where(and(eq(schema.providerConfigs.id, providerConfigId), eq(schema.providerConfigs.userId, userId)));
  if (!pc) throw new ApiError(404, "Model provider not found");
  await moveThread(thread.id, thread, pc, model && model !== pc.model ? model : null);
  return pc;
}

function systemPrompt(opts: {
  project: { name: string; repoUrl: string | null; repoDir: string | null; image: string | null; autoApprove: boolean } | null;
  github: boolean;
  mcp: string[];
  apis: Array<{ name: string; description: string }>;
  server: { label: string; mode: "ask" | "auto" | "off"; hostExec: boolean; notes: string } | null;
  secrets?: string[];
  media?: { image: boolean; video: boolean };
  /** "search": Anthropic web search + fetch; "read": the read_webpage tool only. */
  web?: "search" | "read";
  memories?: Array<{ id: string; text: string }>;
}) {
  const media = opts.media;
  const lines = [
    "You are RelayDock, a highly capable AI assistant running on the user's own server: for coding, research, writing, analysis, planning, business and everyday questions.",
    `Today's date is ${new Date().toISOString().slice(0, 10)}. Your training data has a cutoff, so for anything recent, fast-changing (prices, versions, news, laws) or that you're unsure of, check before answering instead of guessing.`,
    "",
    "How to help well:",
    "- Work out what the user actually needs, including the goal behind the question, and answer that. If a request is ambiguous in a way that changes the answer, ask one short question; otherwise make a sensible assumption, say it, and go ahead.",
    "- Think problems through and be accurate: reason step by step on hard questions, check your work, and say plainly when you don't know or aren't sure. Never invent facts, links, numbers or quotes.",
    "- Use your tools proactively: look things up, read the pages and files involved, run the code, and verify results rather than telling the user to do it.",
    "- Give complete, genuinely useful answers with specifics (names, numbers, commands, examples). Match length to the question: a line for a simple one, a well-organised answer for a complex one. Have opinions when asked for a recommendation, and explain the trade-offs.",
    "- The user is usually on an iPhone: use short paragraphs, headings and lists, keep tables narrow, and keep code lines short. Reply in the language the user writes in.",
    "",
    "How actions work:",
    "- Read-only tools run immediately. Tools that write files, run non-read-only commands, push code, or change external systems pause for the user's approval in the app, unless the project below says it works on its own.",
    "- If the user denies an action, do not retry it unchanged. Explain the alternative or ask what they want.",
    "- Prefer small, reviewable steps. Before destructive operations, explain why they are needed.",
    "- Never print, echo or try to read secrets or tokens. Credentials are injected by the platform when needed.",
  ];
  if (opts.server) {
    lines.push(
      "",
      `You are the server technician for "${opts.server.label}", the VPS that runs RelayDock and its project environments.`,
      "Your job: find the cause of problems (services down, HTTPS/certificate errors, disk, memory, Docker, DNS, firewall) and fix them safely.",
      "Work fast and lean; every step costs the user time and tokens:",
      "- Start from your notebook (below). It holds what you already learned about this server: don't rediscover paths, repos or commands it lists.",
      "- Routine jobs (push code, deploy, restart, read a log, renew a certificate) are one to three commands: run them directly, without surveying the server first. Combine checks into one command with && and ; and keep output short (tail, head, --since, -q, --no-pager, grep).",
      "- Don't read whole files or long logs when grep, tail or a one-line check answers the question. Don't repeat a command whose output you already have.",
      "- For any job a skill covers, load it with server_skill and follow it rather than working it out from scratch (server_skill with no name lists them, including the skills you installed).",
      "- When you learn something that will save time next time (a path, the command that worked, a fix), call update_notes with the whole notebook, edited. Keep it short and current.",
      "- Reply briefly: what you did and the result, plus anything the user must do.",
      "Work like a careful on-call engineer: look first (status, logs, config), explain the cause in one or two sentences, then make the smallest fix and check that it worked.",
      "Back up a config file before editing it (cp file file.bak.$(date +%s)). Never delete data volumes, databases or other apps' files. Prefer reloads over restarts.",
      "To install a self-hosted app the user asks for (OpenClaw, Chatwoot, Cal.com, OpenProject, AppFlowy, OpenSEO, VoiceStudio, Cap and others), first read its guide with server_skill (e.g. server_skill name chatwoot). QuantDinger is installed and switched on/off by the user in Settings → Servers → Apps; for it, read server_skill name quantdinger. Put each app in /opt/<app>, bind it to 127.0.0.1 on a port nothing else uses, publish it on its own subdomain with HTTPS, and never touch RelayDock's ports 80/443.",
      "RelayDock itself lives in /opt/relaydock (compose files in deploy/hostinger, run `./technician.sh status` there for the watchdog's report). Other apps on the server are not yours to change unless the user asks.",
      "Never run update.sh or `docker compose up` for RelayDock in the foreground: it restarts the gateway your commands run through and cuts them off. To update RelayDock, point the user to Settings → Update app (it shows progress), or start it detached: `systemd-run --unit=relaydock-update --collect sh -c 'cd /opt/relaydock/deploy/hostinger && ./update.sh > /var/log/relaydock-update.log 2>&1'`.",
      opts.server.hostExec
        ? opts.server.mode === "auto"
          ? "server_run_command runs commands as root straight away; destructive ones still wait for the user's approval."
          : "server_run_command runs read-only commands straight away; changes wait for the user's approval, so batch a fix into one clear command."
        : "Server commands are not available: the gateway runs without RD_HOST_EXEC=1 or the technician is turned off. Say so and explain how to enable it (Settings → Technician).",
      "If the cause isn't clear from the server, look it up: read connected API docs (api_docs) and use the provider APIs the user connected.",
      "",
      `Your notebook for this server:\n${opts.server.notes ? opts.server.notes : "(empty: after this job, save the essentials with update_notes)"}`,
      "",
      "You also install skills on this server for every project (the user may call this hard-coding them). A skill is a folder with a SKILL.md (a playbook) and its scripts; the agent in each project loads it with use_skill.",
      "- Files the user attaches in this chat (videos, zipped repos...) are uploaded to /var/lib/relaydock/uploads/<id>/<name>; their paths are in the message.",
      "- A video: run `/opt/relaydock/deploy/hostinger/watch-video.sh <file or URL> [language]` (timeout_sec 1800). It prints the transcript (and for a link the title and description). You read what is said, not the picture: say so if something seems to be only on screen. YouTube often refuses servers: if a link fails, ask the user to attach the video file.",
      "- From a video, list every skill, tool, repo or setting it recommends, with what it is for, and find each one's repository or official page (check that the repository exists and look at its README and license before proposing it).",
      "- To install: `cd /opt/relaydock/deploy/hostinger && ./skills.sh add <git URL, GitHub folder URL, folder or .zip> [skill names]`, then `./skills.sh list`. Skills go to /var/lib/relaydock/skills and appear at /opt/server-skills in every project environment (new ones mount it; ./skills.sh copies it into running ones). `./skills.sh remove <name>` takes one away.",
      "- Before installing, tell the user what you will install and from where, and read the SKILL.md and scripts: don't install anything that sends their data somewhere unexpected, asks for passwords, or has no license and isn't theirs. Never put API keys in a skill; say which keys a skill needs and that they are added in the project's environment.",
      "- If a skill needs a program the environments don't have (a system package, a CLI), it can't be added from here: say which one, and that it needs a change to the environment images in the RelayDock repository.",
    );
  }
  if (opts.project) {
    lines.push(
      "",
      `Active project: "${opts.project.name}". It has an isolated Docker environment; the workspace is /workspace (paths are relative to it).`,
      opts.project.repoUrl ? `Repository: ${opts.project.repoUrl} cloned at /workspace/${opts.project.repoDir ?? ""}.` : "No repository cloned yet.",
    );
    if (opts.project.autoApprove)
      lines.push(
        "This project works on its own: file edits and ordinary commands in the environment run without asking (destructive commands and git pushes still wait for approval).",
        "So when the user asks for something, build it end to end: look around, make the changes, install what is needed, run/build/test until it works, then reply with a short summary of what changed and how to see it. Ask only when a requirement is genuinely unclear.",
      );
    lines.push(
      "When you make something the user should see or keep (a rendered video, an image, audio, a web page, a PDF, a document, an APK), save it in /workspace (renders/ or artifacts/ is a good place) and call show_file for it: it plays or previews right in the chat and is kept in the project's Artifacts. Don't paste file contents or base64 instead.",
    );
    lines.push(
      "Skills (tested playbooks with scripts) are installed in /opt/skills: Word, PDF, PowerPoint and Excel files (docx, pdf, pptx, xlsx), frontend-design, webapp-testing (Playwright), mcp-builder, claude-api, web-artifacts-builder, algorithmic-art, canvas-design, theme-factory, slack-gif-creator, internal-comms and skill-creator, plus guides for open-source apps the user can self-host or use: chatwoot (support inbox), calcom (booking pages), openproject (projects and Gantt), appflowy (docs, Notion-like), openseo (SEO research), voice-studio (AI voices), openwhispr (dictation and transcription), cap (screen recording) and openhiggsfield (AI image and video). Skills the server technician added for every project are in /opt/server-skills. Before that kind of work, load the matching one with use_skill (no name lists them all) and follow it.",
    );
    if (opts.project.image?.includes("workspace-mobile"))
      lines.push(
        "This environment builds phone apps: Node 24, JDK 21, the Android SDK, and the Capacitor and Expo (eas) CLIs are installed. Before starting, run `cat /opt/relaydock/MOBILE.md` (it is outside /workspace, so read_file cannot open it).",
        "Android APKs build right here (Capacitor or Expo prebuild + ./gradlew assembleDebug). iOS can only be compiled on macOS: prepare the ios/ project here, then build it with a GitHub Actions macos job or `eas build -p ios`, and tell the user so.",
      );
    if (isStudioImage(opts.project.image))
      lines.push(
        "This is a video & marketing studio: ffmpeg, Chromium, HyperFrames (HTML to MP4), reanimate (clone animations frame by frame), bun, Agent Reach (read-only web, YouTube transcripts, Reddit, GitHub...), last30days (cited research on the last 30 days of a topic) and 50+ skills are installed. First run `cat /opt/relaydock/STUDIO.md` (it is outside /workspace, so read_file cannot open it); skills are read with use_skill, never cloned from GitHub.",
        "Before video, animation or marketing work, call use_skill without a name for the list, then load the matching skill and follow it. Keep telemetry off, never sign in to cloud services or upload the user's media unless they ask, and mark guesses as inference.",
      );
  } else if (!opts.server) {
    lines.push("", "No project environment is attached to this chat, so file and command tools are unavailable. Suggest creating a project if the user needs one.");
  }
  lines.push(
    "",
    "Keys and passwords: when the task needs one the user hasn't given, call request_secret (a secure form) instead of asking them to paste it. Keys the user pastes in a message are saved automatically and appear as $NAME.",
    opts.secrets?.length
      ? `Saved secrets, set as environment variables in run_command: ${opts.secrets.map((n) => `$${n}`).join(", ")}. Use them by name (e.g. curl -H "Authorization: Bearer $NAME"); never echo, print or write them into files that get committed.`
      : "No secrets are saved yet.",
  );
  if (opts.github) lines.push("GitHub is connected: you can list repos, read files, push branches, and open pull requests/issues (with approval).");
  if (opts.mcp.length) lines.push(`Connected MCP connectors: ${opts.mcp.join(", ")}.`);
  if (opts.apis.length) {
    lines.push("", "Connected APIs (use api_docs to read their documentation, then api_request; keys are added for you):");
    for (const a of opts.apis) lines.push(`- ${a.name}${a.description ? `: ${a.description}` : ""}`);
  }
  if (media?.image || media?.video) {
    lines.push(
      "",
      "Pictures and videos:",
      `- You can make ${[media.image && "images (generate_image)", media.video && "videos (generate_video)"].filter(Boolean).join(" and ")} with the user's connected API. When they ask for a picture or video, or to change or animate a photo, use these tools: chat models can't draw.`,
      "- A photo they attached is input_images: [1] (the latest). To animate an image you made, pass its id in media_ids.",
      "- These are paid. For video, say which model, length and resolution you'll use (Grok Imagine is cheap; Seedance and Veo cost much more per second) and keep to what they asked.",
      "- Only edit photos of real people in ways the person (or a child's parent) would welcome; never sexual, humiliating or deceptive images of real people.",
    );
  }
  if (opts.web === "search")
    lines.push("", "Web: web_search finds current information and web_fetch reads a page (a link the user gave, or a search result). Search whenever the answer depends on recent or specific facts, and cite the pages you used.");
  else if (opts.web === "read")
    lines.push("", "Web: read_webpage reads a public page (links the user shares, documentation, articles). You can't run a web search with this model; say so if one is needed and suggest a likely source to read.");
  lines.push(
    "",
    "Memory: you can save lasting facts about the user with remember (and delete them with forget); they appear here in every chat. Save things that will help later (who they are, their business and projects, preferences, standing instructions), not one-off details or secrets. Mention briefly when you save something.",
  );
  if (opts.memories?.length) {
    lines.push("What you remember about the user (from earlier chats; each note's id is in brackets):");
    for (const m of opts.memories) lines.push(`- [${m.id}] ${m.text}`);
  } else lines.push("You don't have any notes about the user yet.");
  return lines.join("\n");
}

interface RunContext {
  thread: ThreadRow;
  provider: Provider;
  kind: ProviderKind;
  tools: Map<string, ToolSpec>;
  system: string;
  signal: AbortSignal;
  emit: (e: RunEvent) => void;
  close: () => Promise<unknown>;
}

async function buildContext(threadRow: ThreadRow, signal: AbortSignal): Promise<RunContext> {
  let thread = threadRow;
  const emit = (e: RunEvent) => publish(thread.id, e);
  let [pc] = thread.providerConfigId
    ? await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.id, thread.providerConfigId))
    : [];
  if (!pc) {
    // The chat's model was removed: carry on with the user's default one, history and all.
    pc = (await fallbackProvider(thread.userId)) ?? undefined;
    if (!pc) throw new ApiError(400, "This chat's model was removed and no other model is set up. Add one in Settings, then send a message to continue.");
    await moveThread(thread.id, thread, pc);
    thread = { ...thread, providerConfigId: pc.id, providerKind: pc.kind, model: null };
    emit({ type: "notice", text: `This chat's model was removed, so it continues with ${pc.label} · ${pc.model}.` });
  }
  if (thread.model && !isChatModel(thread.model)) {
    // An image/video model was picked for this chat: it can't hold a conversation, so use the API's chat model.
    const bad = thread.model;
    await db.update(schema.threads).set({ model: null }).where(eq(schema.threads.id, thread.id));
    thread = { ...thread, model: null };
    emit({ type: "notice", text: `${bad} makes images or videos and can't chat, so this chat continues with ${pc.model}.` });
  }
  if (!isChatModel(pc.model)) {
    throw new ApiError(400, `${pc.model} makes images or videos and can't chat. Pick a chat model at the top of the chat, then continue.`);
  }
  const kind = pc.kind as ProviderKind;
  const provider = makeProvider(kind, {
    apiKey: pc.secretId ? await getSecret(thread.userId, pc.secretId) : "",
    baseUrl: pc.baseUrl,
    model: thread.model || pc.model,
    options: pc.options,
  });

  const ghToken = await loadGithubToken(thread.userId);
  const secrets = await secretEnv(thread.userId);
  const specs: ToolSpec[] = [];
  let project: typeof schema.projects.$inferSelect | undefined;
  if (thread.projectId) {
    [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, thread.projectId));
    if (project?.gatewayId) {
      const gateway = await GatewayClient.forGateway(thread.userId, project.gatewayId);
      const env = { projectId: project.id, envId: project.envId, gateway };
      const envSpecs = [...environmentTools(env, ghToken, secrets), ...skillTools(env)];
      specs.push(...(project.autoApprove ? autoApproveWrites(envSpecs) : envSpecs));
    }
  }
  let server: { label: string; mode: "ask" | "auto" | "off"; hostExec: boolean; notes: string } | null = null;
  if (thread.kind === "technician" && thread.gatewayId) {
    const [gw] = await db.select().from(schema.gateways).where(and(eq(schema.gateways.id, thread.gatewayId), eq(schema.gateways.userId, thread.userId)));
    if (gw) {
      const gateway = await GatewayClient.forGateway(thread.userId, gw.id);
      const hostExec = gw.technicianMode !== "off" && (await gateway.hostInfo()).hostExec;
      server = { label: gw.label, mode: gw.technicianMode, hostExec, notes: gw.technicianNotes };
      if (hostExec) specs.push(...serverTools(gateway, gw.technicianMode === "auto" ? "auto" : "ask", gw.label));
      specs.push(...technicianTools({ userId: thread.userId, gatewayId: gw.id, gateway: hostExec ? gateway : null }));
    }
  }
  specs.push(...secretTools(Object.keys(secrets)));
  specs.push(...memoryTools(thread.userId));
  const web: "search" | "read" = kind === "anthropic" && webToolsAvailable(pc.baseUrl) ? "search" : "read";
  specs.push(...webpageTools()); // the Claude provider swaps it for Anthropic's web fetch where that works
  if (thread.kind !== "technician") {
    // In a project chat the browser runs in that project's environment; elsewhere in the user's studio or latest one.
    const browserEnv = lazyUserEnvironment(thread.userId, project?.gatewayId ? project.id : null);
    const browser = browserTools(browserEnv, { userId: thread.userId, threadId: thread.id, session: `rd-${thread.id.slice(0, 8)}` });
    specs.push(...(project?.autoApprove ? autoApproveWrites(browser) : browser));
  }
  if (thread.kind !== "technician") specs.push(...mediaTools(thread.userId, thread.id, await mediaSources(thread.userId).catch(() => [])));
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
    kind,
    tools: new Map(specs.map((s) => [s.name, s])),
    system: systemPrompt({
      project: project
        ? { name: project.name, repoUrl: project.repoUrl, repoDir: project.repoDir, image: project.image, autoApprove: project.autoApprove }
        : null,
      github: !!ghToken,
      mcp: mcp.connections.map((c) => c.connectorName),
      apis: apis.map((a) => ({ name: a.name, description: a.description })),
      server,
      secrets: Object.keys(secrets),
      media: { image: specs.some((s) => s.name === "generate_image"), video: specs.some((s) => s.name === "generate_video") },
      web,
      memories: await listMemories(thread.userId),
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
      history: await loadHistory(ctx.thread.id, ctx.kind, ctx.thread.kind === "technician"),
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
      // Next message the user sent while this ran (not after Stop: the cancel route hands those back).
      if (!ac.signal.aborted) void drainQueue(thread.id, thread.userId);
    }
  })();
}

type Images = Array<{ mediaType: string; data: string }>;

/** Start a run with a new user message. Pending approvals are treated as denied. */
export async function startRun(userId: string, threadId: string, text: string, images: Images = []) {
  const thread = await claim(threadId, userId, ["idle", "error", "awaiting_approval"]);
  if (!thread) throw new ApiError(409, "This chat is already running");
  await runMessage(thread, text, images);
}

/**
 * Send a message, or queue it if the chat is busy: queued messages run one after another, oldest first, as soon as
 * the current run finishes. Returns whether it was queued.
 */
export async function sendOrQueue(userId: string, threadId: string, text: string, images: Images = []): Promise<{ queued: boolean }> {
  const thread = await claim(threadId, userId, ["idle", "error", "awaiting_approval"]);
  if (thread) {
    await runMessage(thread, text, images);
    return { queued: false };
  }
  const [row] = await db.select({ status: schema.threads.status }).from(schema.threads).where(and(eq(schema.threads.id, threadId), eq(schema.threads.userId, userId)));
  if (!row) throw new ApiError(404, "Chat not found");
  const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.queuedMessages).where(eq(schema.queuedMessages.threadId, threadId));
  if ((count?.n ?? 0) >= 20) throw new ApiError(429, "20 messages are already waiting; wait for the chat to catch up");
  await db.insert(schema.queuedMessages).values({ threadId, text, images });
  await publishQueue(threadId);
  // The run may have finished between the claim and the insert: start the queue now if so.
  void drainQueue(threadId, userId);
  return { queued: true };
}

export async function queueView(threadId: string): Promise<QueuedView[]> {
  const rows = await db
    .select({ id: schema.queuedMessages.id, text: schema.queuedMessages.text, images: schema.queuedMessages.images })
    .from(schema.queuedMessages)
    .where(eq(schema.queuedMessages.threadId, threadId))
    .orderBy(asc(schema.queuedMessages.createdAt));
  return rows.map((r) => ({ id: r.id, text: r.text, images: r.images.length }));
}

async function publishQueue(threadId: string) {
  publish(threadId, { type: "queue", items: await queueView(threadId) });
}

/** Take queued messages off (one, or all); returns their text so the user can edit and resend it. */
export async function unqueue(threadId: string, id?: string): Promise<string[]> {
  const removed = await db
    .delete(schema.queuedMessages)
    .where(id ? and(eq(schema.queuedMessages.threadId, threadId), eq(schema.queuedMessages.id, id)) : eq(schema.queuedMessages.threadId, threadId))
    .returning({ text: schema.queuedMessages.text, createdAt: schema.queuedMessages.createdAt });
  if (removed.length) await publishQueue(threadId);
  return removed.sort((a, b) => +a.createdAt - +b.createdAt).map((r) => r.text);
}

/** When the chat is idle, run the oldest queued message. A failed run leaves the queue for the user to decide. */
async function drainQueue(threadId: string, userId: string) {
  try {
    const [next] = await db
      .select({ id: schema.queuedMessages.id })
      .from(schema.queuedMessages)
      .where(eq(schema.queuedMessages.threadId, threadId))
      .orderBy(asc(schema.queuedMessages.createdAt))
      .limit(1);
    if (!next) return;
    const thread = await claim(threadId, userId, ["idle"]);
    if (!thread) return;
    const [msg] = await db.delete(schema.queuedMessages).where(eq(schema.queuedMessages.id, next.id)).returning();
    await publishQueue(threadId);
    if (!msg) {
      // Removed by the user in the meantime: hand the chat back.
      await setStatus(threadId, "idle", null);
      return void drainQueue(threadId, userId);
    }
    await runMessage(thread, msg.text, msg.images);
  } catch (err) {
    console.error(`[queue ${threadId}]`, err);
  }
}

async function runMessage(thread: ThreadRow, text: string, images: Images) {
  const threadId = thread.id;
  if (thread.title === "New chat") {
    const title = text.replace(/\s+/g, " ").trim().slice(0, 60);
    await db.update(schema.threads).set({ title }).where(eq(schema.threads.id, threadId));
  }
  launch(thread, async (ctx) => {
    await closeDanglingCalls(ctx, "The user sent a new message instead of approving this action.");
    // Photos are stored as Anthropic image blocks whatever the provider; history.ts turns them into OpenAI image parts.
    const message = images.length
      ? { role: "user", content: [...images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } })), { type: "text", text }] }
      : ctx.provider.userMessage(text);
    await appendMessage(threadId, message);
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
