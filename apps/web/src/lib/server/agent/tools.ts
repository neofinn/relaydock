import "server-only";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Risk, RunEvent } from "@/lib/events";
import { db, schema } from "../db";
import { GatewayClient } from "../gateway-client";
import { gh, isGithubUrl, type RepoSummary } from "../github";
import type { McpConnection } from "../mcp";
import { classifyCommand, classifyHostCommand } from "./risk";
import { callApi, readDocs, type ApiConnection } from "../api-connections";
import { skillCommand } from "./skills";
import { scrub } from "../user-secrets";
import { addMemory, deleteMemory } from "../memory";
import { assertSafeOutboundUrl } from "../url-guard";
import { htmlToText } from "@/lib/html-text";
import { generateImages, generateVideo, pickSource, type MediaSource, type SavedMedia } from "../media";

export interface ToolOutput {
  content: string;
  isError?: boolean;
}

export interface ToolContext {
  userId: string;
  toolCallId: string;
  signal: AbortSignal;
  emit: (e: RunEvent) => void;
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  validate: (input: unknown) => { ok: true; value: unknown } | { ok: false; error: string };
  classify: (input: unknown) => { risk: Risk; reason: string | null; autoApprove: boolean };
  run: (input: unknown, ctx: ToolContext) => Promise<ToolOutput>;
}

const MODEL_OUTPUT_LIMIT = 30_000;
const STORED_OUTPUT_LIMIT = 200_000;

/** Keep the head and tail of long output so the model sees both the command and the error. */
export function clip(text: string, limit = MODEL_OUTPUT_LIMIT): string {
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.3);
  const tail = limit - head;
  return `${text.slice(0, head)}\n\n[... ${text.length - limit} characters omitted ...]\n\n${text.slice(-tail)}`;
}

export function zodTool<S extends z.ZodType>(def: {
  name: string;
  description: string;
  schema: S;
  classify: (input: z.infer<S>) => { risk: Risk; reason?: string | null; autoApprove?: boolean };
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<ToolOutput>;
}): ToolSpec {
  const { $schema: _ignored, ...inputSchema } = z.toJSONSchema(def.schema) as Record<string, unknown>;
  return {
    name: def.name,
    description: def.description,
    inputSchema,
    validate: (input) => {
      const r = def.schema.safeParse(input);
      return r.success
        ? { ok: true, value: r.data }
        : { ok: false, error: r.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") };
    },
    classify: (input) => {
      const c = def.classify(input as z.infer<S>);
      return { risk: c.risk, reason: c.reason ?? null, autoApprove: c.autoApprove ?? c.risk === "read" };
    },
    run: (input, ctx) => def.run(input as z.infer<S>, ctx),
  };
}

export interface ProjectContext {
  projectId: string;
  envId: string;
  gateway: GatewayClient;
}

/** Stream an exec (command or clone) into a command_runs row + live events. */
async function streamCommand(
  project: { projectId: string | null },
  ctx: ToolContext,
  label: string,
  frames: AsyncIterable<import("@relaydock/shared").ExecFrame>,
  secrets: Record<string, string> = {},
): Promise<ToolOutput> {
  const [run] = await db
    .insert(schema.commandRuns)
    .values({ projectId: project.projectId, toolCallId: ctx.toolCallId, source: "agent", command: label })
    .returning({ id: schema.commandRuns.id });
  let output = "";
  let exitCode: number | null = null;
  let timedOut = false;
  let error: string | null = null;
  try {
    for await (const f of frames) {
      if (f.type === "stdout" || f.type === "stderr") {
        // A key the user saved never shows in the output, the log or what the model reads.
        const data = scrub(f.data, secrets);
        output += data;
        ctx.emit({ type: "command_output", toolCallId: ctx.toolCallId, stream: f.type, data });
      } else if (f.type === "exit") {
        exitCode = f.code;
        timedOut = f.timedOut;
      } else if (f.type === "error") error = f.message;
    }
  } catch (e) {
    error = ctx.signal.aborted ? "Cancelled" : (e as Error).message;
  }
  await db
    .update(schema.commandRuns)
    .set({ output: output.slice(-STORED_OUTPUT_LIMIT), exitCode, timedOut, finishedAt: new Date() })
    .where(eq(schema.commandRuns.id, run!.id));
  const status = error ? `error: ${error}` : timedOut ? "timed out" : `exit code ${exitCode}`;
  return { content: `[${status}]\n${clip(output)}`, isError: !!error || timedOut || exitCode !== 0 };
}

export function environmentTools(project: ProjectContext, githubToken: string | null, secrets: Record<string, string> = {}): ToolSpec[] {
  const { gateway, envId } = project;
  const tools: ToolSpec[] = [
    zodTool({
      name: "list_files",
      description: "List files and directories in the project workspace (/workspace). Skips .git and node_modules.",
      schema: z.object({
        path: z.string().default(".").describe("Directory relative to /workspace"),
        depth: z.number().int().min(1).max(6).default(2),
      }),
      classify: () => ({ risk: "read" }),
      run: async (i) => {
        const r = await gateway.listFiles(envId, i.path, i.depth);
        const lines = r.entries.map((e) => `${e.type === "dir" ? "d" : "-"} ${e.path}${e.type === "file" ? ` (${e.size}b)` : ""}`);
        return { content: (lines.join("\n") || "(empty)") + (r.truncated ? "\n[truncated]" : "") };
      },
    }),
    zodTool({
      name: "read_file",
      description: "Read a text file from the project workspace.",
      schema: z.object({ path: z.string().describe("Path relative to /workspace") }),
      classify: () => ({ risk: "read" }),
      run: async (i) => {
        const r = await gateway.readFile(envId, i.path, 400_000);
        return { content: clip(r.content, 100_000) + (r.truncated ? `\n[file truncated; ${r.size} bytes total]` : "") };
      },
    }),
    zodTool({
      name: "show_file",
      description:
        "Show a file to the user in the chat: a rendered video, image, audio, web page (HTML), PDF or any file they should see or download. " +
        "Videos, images and audio play inline; pages open in a preview. It also appears in the project's Artifacts. Call it whenever you " +
        "produce something the user asked for (for example after rendering a video), once per file.",
      schema: z.object({
        path: z.string().min(1).describe("Path relative to /workspace, e.g. renders/intro.mp4 or site/index.html"),
        caption: z.string().max(300).optional().describe("One short line about what it is"),
      }),
      classify: () => ({ risk: "read" }),
      run: async (i) => {
        const r = await gateway.readFile(envId, i.path, 1);
        return { content: `Shown to the user in the chat and in Artifacts: ${r.path} (${r.size} bytes).` };
      },
    }),
    zodTool({
      name: "write_file",
      description: "Create or overwrite a file in the project workspace with the full given content. Requires user approval.",
      schema: z.object({ path: z.string(), content: z.string().describe("Complete file contents") }),
      classify: () => ({ risk: "write" }),
      run: async (i) => {
        const r = await gateway.writeFile(envId, i.path, i.content);
        return { content: `Wrote ${r.bytes} bytes to ${r.path}` };
      },
    }),
    zodTool({
      name: "edit_file",
      description:
        "Replace one exact occurrence of old_string with new_string in a workspace file. old_string must match exactly once. Requires user approval.",
      schema: z.object({ path: z.string(), old_string: z.string().min(1), new_string: z.string() }),
      classify: () => ({ risk: "write" }),
      run: async (i) => {
        const f = await gateway.readFile(envId, i.path, 5_000_000);
        if (f.truncated) return { content: "File too large to edit safely", isError: true };
        const count = f.content.split(i.old_string).length - 1;
        if (count !== 1) return { content: `old_string matched ${count} times; it must match exactly once`, isError: true };
        await gateway.writeFile(envId, i.path, f.content.replace(i.old_string, () => i.new_string));
        return { content: `Edited ${f.path}` };
      },
    }),
    zodTool({
      name: "run_command",
      description:
        "Run a shell command (sh -c) in the project's isolated Docker environment, working directory /workspace. Read-only commands run immediately; anything else waits for the user's approval. Output is streamed to the user's command log. The user's saved secrets are set as environment variables ($NAME): use them by name and never print them.",
      schema: z.object({
        command: z.string().min(1),
        cwd: z.string().optional().describe("Working directory relative to /workspace"),
        timeout_sec: z.number().int().min(1).max(3600).default(300),
      }),
      classify: (i) => classifyCommand(i.command),
      run: (i, ctx) =>
        streamCommand(
          project,
          ctx,
          i.command,
          gateway.exec(envId, { command: i.command, cwd: i.cwd, timeoutSec: i.timeout_sec, env: secrets }, ctx.signal),
          secrets,
        ),
    }),
    zodTool({
      name: "git_clone",
      description:
        "Clone a git repository (https URL) into the workspace. Uses the user's connected GitHub credentials for github.com URLs without exposing them to the environment.",
      schema: z.object({
        url: z.string().url(),
        dir: z.string().optional().describe("Target directory relative to /workspace; defaults to the repo name"),
        branch: z.string().optional(),
      }),
      classify: () => ({ risk: "write" }),
      run: (i, ctx) =>
        streamCommand(
          project,
          ctx,
          `git clone ${i.url}${i.dir ? ` ${i.dir}` : ""}`,
          gateway.clone(envId, { url: i.url, dir: i.dir, branch: i.branch, token: isGithubUrl(i.url) ? (githubToken ?? undefined) : undefined }, ctx.signal),
        ),
    }),
  ];
  if (githubToken) {
    tools.push(
      zodTool({
        name: "git_push",
        description:
          "Push a branch from a repository in the workspace to its GitHub origin using the user's GitHub credentials. Never force-pushes. Requires user approval.",
        schema: z.object({
          dir: z.string().describe("Repository directory relative to /workspace"),
          branch: z.string().regex(/^[\w./-]+$/),
          remote: z.string().regex(/^[\w.-]+$/).default("origin"),
        }),
        classify: (i) => ({ risk: "write", reason: `pushes ${i.branch} to ${i.remote}` }),
        run: (i, ctx) => {
          const header = `Authorization: Basic ${Buffer.from(`x-access-token:${githubToken}`).toString("base64")}`;
          return streamCommand(
            project,
            ctx,
            `git push ${i.remote} ${i.branch}`,
            gateway.exec(
              envId,
              {
                command: `git push -u "$RD_REMOTE" "refs/heads/$RD_BRANCH:refs/heads/$RD_BRANCH"`,
                cwd: i.dir,
                timeoutSec: 600,
                env: {
                  RD_REMOTE: i.remote,
                  RD_BRANCH: i.branch,
                  GIT_TERMINAL_PROMPT: "0",
                  GIT_CONFIG_COUNT: "1",
                  GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
                  GIT_CONFIG_VALUE_0: header,
                },
              },
              ctx.signal,
            ),
          );
        },
      }),
    );
  }
  return tools;
}

export function githubTools(token: string): ToolSpec[] {
  return [
    zodTool({
      name: "github_list_repos",
      description: "List repositories the user can access on GitHub, most recently pushed first.",
      schema: z.object({ query: z.string().optional().describe("Optional case-insensitive filter on owner/name") }),
      classify: () => ({ risk: "read" }),
      run: async (i) => {
        const repos = await gh<RepoSummary[]>(token, "/user/repos?per_page=100&sort=pushed");
        const q = i.query?.toLowerCase();
        const list = repos.filter((r) => !q || r.full_name.toLowerCase().includes(q)).slice(0, 50);
        return { content: list.map((r) => `${r.full_name}${r.private ? " (private)" : ""} — default ${r.default_branch}`).join("\n") || "No repositories" };
      },
    }),
    zodTool({
      name: "github_read_file",
      description: "Read a file from a GitHub repository without cloning it.",
      schema: z.object({ owner: z.string(), repo: z.string(), path: z.string(), ref: z.string().optional() }),
      classify: () => ({ risk: "read" }),
      run: async (i) => {
        const q = i.ref ? `?ref=${encodeURIComponent(i.ref)}` : "";
        const f = await gh<{ content?: string; encoding?: string; type: string }>(
          token,
          `/repos/${encodeURIComponent(i.owner)}/${encodeURIComponent(i.repo)}/contents/${i.path.split("/").map(encodeURIComponent).join("/")}${q}`,
        );
        if (f.type !== "file" || !f.content) return { content: `${i.path} is a ${f.type}, not a file`, isError: true };
        return { content: clip(Buffer.from(f.content, "base64").toString("utf8"), 100_000) };
      },
    }),
    zodTool({
      name: "github_create_pull_request",
      description: "Open a pull request on GitHub. Requires user approval.",
      schema: z.object({
        owner: z.string(),
        repo: z.string(),
        title: z.string().min(1),
        head: z.string().describe("Branch with the changes"),
        base: z.string().describe("Branch to merge into"),
        body: z.string().default(""),
        draft: z.boolean().default(true),
      }),
      classify: () => ({ risk: "write" }),
      run: async (i) => {
        const pr = await gh<{ html_url: string; number: number }>(token, `/repos/${i.owner}/${i.repo}/pulls`, {
          method: "POST",
          body: JSON.stringify({ title: i.title, head: i.head, base: i.base, body: i.body, draft: i.draft }),
        });
        return { content: `Opened PR #${pr.number}: ${pr.html_url}` };
      },
    }),
    zodTool({
      name: "github_create_issue",
      description: "Open an issue on GitHub. Requires user approval.",
      schema: z.object({ owner: z.string(), repo: z.string(), title: z.string().min(1), body: z.string().default("") }),
      classify: () => ({ risk: "write" }),
      run: async (i) => {
        const issue = await gh<{ html_url: string; number: number }>(token, `/repos/${i.owner}/${i.repo}/issues`, {
          method: "POST",
          body: JSON.stringify({ title: i.title, body: i.body }),
        });
        return { content: `Opened issue #${issue.number}: ${issue.html_url}` };
      },
    }),
  ];
}

function sanitizeName(s: string) {
  return s.replace(/[^a-zA-Z0-9_-]/g, "_");
}

/** Expose remote MCP tools as mcp_<connector>__<tool> (max 64 chars, unique). */
export function mcpTools(connections: McpConnection[]): ToolSpec[] {
  const used = new Set<string>();
  const out: ToolSpec[] = [];
  for (const conn of connections) {
    for (const tool of conn.tools) {
      let name = `mcp_${sanitizeName(conn.connectorName).slice(0, 20)}__${sanitizeName(tool.name)}`.slice(0, 64);
      for (let n = 2; used.has(name); n++) name = `${name.slice(0, 60)}_${n}`;
      used.add(name);
      const readOnly = tool.annotations?.readOnlyHint === true;
      const destructive = tool.annotations?.destructiveHint === true && !readOnly;
      const schemaObj = (tool.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : {}) as Record<string, unknown>;
      out.push({
        name,
        description: `[${conn.connectorName}] ${tool.description ?? tool.name}`.slice(0, 1024),
        inputSchema: { type: "object", ...schemaObj },
        validate: (input) =>
          input && typeof input === "object" && !Array.isArray(input)
            ? { ok: true, value: input }
            : { ok: false, error: "input must be an object" },
        classify: () => ({
          risk: destructive ? "destructive" : readOnly ? "read" : "write",
          reason: destructive ? "connector marks this tool destructive" : null,
          autoApprove: readOnly && conn.autoApproveReads,
        }),
        run: async (input, ctx) => {
          const res = await conn.client.callTool({ name: tool.name, arguments: input as Record<string, unknown> }, undefined, {
            signal: ctx.signal,
            timeout: 120_000,
          });
          const parts = (res.content as Array<{ type: string; text?: string; resource?: { text?: string; uri?: string } }> | undefined) ?? [];
          const text = parts
            .map((p) => (p.type === "text" ? p.text : p.type === "resource" ? (p.resource?.text ?? p.resource?.uri) : `[${p.type} content]`))
            .filter(Boolean)
            .join("\n");
          const structured = res.structuredContent ? `\n${JSON.stringify(res.structuredContent)}` : "";
          return { content: clip((text || "(no content)") + structured), isError: res.isError === true };
        },
      });
    }
  }
  return out;
}

/**
 * The server technician's tools: commands on the VPS itself (root, through the gateway's host exec).
 * mode "ask": read-only commands run, the rest wait for approval. mode "auto": everything runs except
 * destructive commands (stopping services, deleting containers/volumes, firewall/account changes, reboots).
 */
export function serverTools(gateway: GatewayClient, mode: "ask" | "auto", serverLabel: string): ToolSpec[] {
  const classify = (command: string) => {
    const c = classifyHostCommand(command);
    return { ...c, autoApprove: c.risk === "read" || (mode === "auto" && c.risk === "write") };
  };
  return [
    zodTool({
      name: "server_run_command",
      description:
        `Run a shell command as root directly on the server "${serverLabel}" (the VPS itself, not a project container): ` +
        "inspect services, Docker, logs, disk, network, certificates, and fix problems. " +
        (mode === "auto"
          ? "Commands run straight away, except destructive ones (stopping services, deleting containers/volumes, firewall or account changes, reboots), which wait for the user's approval."
          : "Read-only commands run straight away; anything that changes the server waits for the user's approval.") +
        " Prefer non-interactive flags (-y, --no-pager) and bounded output (tail, --since). Output streams to the user.",
      schema: z.object({
        command: z.string().min(1),
        cwd: z.string().regex(/^\//).optional().describe("Absolute working directory on the server; default /root"),
        timeout_sec: z.number().int().min(1).max(3600).default(120),
      }),
      classify: (i) => classify(i.command),
      run: async (i, ctx) => {
        const r = await streamCommand({ projectId: null }, ctx, i.command, gateway.hostExec({ command: i.command, cwd: i.cwd, timeoutSec: i.timeout_sec }, ctx.signal));
        // The user sees the full output as it streams; the model gets a shorter head and tail (it can grep for more).
        return { ...r, content: clip(r.content, 12_000) };
      },
    }),
    zodTool({
      name: "server_read_file",
      description: `Read a text file on the server "${serverLabel}" (absolute path), e.g. a config file or log. Shows at most the last max_lines lines.`,
      schema: z.object({ path: z.string().regex(/^\//, "absolute path"), max_lines: z.number().int().min(1).max(5000).default(400) }),
      classify: () => ({ risk: "read" }),
      run: (i, ctx) =>
        streamCommand(
          { projectId: null },
          ctx,
          `tail -n ${i.max_lines} ${i.path}`,
          gateway.hostExec({ command: `tail -n ${i.max_lines} -- '${i.path.replace(/'/g, `'\\''`)}'`, timeoutSec: 30 }, ctx.signal),
        ),
    }),
  ];
}

/** Tools for every API the user connected (Settings → APIs): read its docs, then call it with the key injected. */
export function apiTools(userId: string, conns: ApiConnection[]): ToolSpec[] {
  if (!conns.length) return [];
  const names = conns.map((c) => c.name) as [string, ...string[]];
  const byName = new Map(conns.map((c) => [c.name, c]));
  const get = (name: string) => {
    const c = byName.get(name);
    if (!c) throw new Error(`Unknown API ${name}`);
    return c;
  };
  return [
    zodTool({
      name: "api_docs",
      description:
        "Read the documentation of a connected API. Without a query: an overview (endpoint list for OpenAPI docs). " +
        "With a query: the endpoints or sections that match. Read the docs before calling an endpoint you haven't used.",
      schema: z.object({ api: z.enum(names), query: z.string().optional().describe("Words to look for, e.g. 'dns records zone'") }),
      classify: () => ({ risk: "read" }),
      run: async (i) => {
        const c = get(i.api);
        return { content: `${c.name} — base URL ${c.baseUrl}${c.description ? `\n${c.description}` : ""}\n\n${readDocs(c.docs, i.query)}` };
      },
    }),
    zodTool({
      name: "api_request",
      description:
        "Call an endpoint of a connected API. The path is relative to the API's base URL; the API key is added by the platform " +
        "(never put keys in headers or the query). GET/HEAD may run straight away; anything that changes data waits for the user's approval.",
      schema: z.object({
        api: z.enum(names),
        method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
        path: z.string().min(1).describe("e.g. /api/dns/v1/zones/example.com"),
        query: z.record(z.string(), z.string()).optional(),
        headers: z.record(z.string(), z.string()).optional(),
        body: z.unknown().optional().describe("JSON body (object) or a string"),
      }),
      classify: (i) => {
        const c = byName.get(i.api);
        if (i.method === "GET" || i.method === "HEAD") return { risk: "read", autoApprove: c?.autoApproveReads ?? false };
        if (i.method === "DELETE") return { risk: "destructive", reason: `DELETE on ${i.api}` };
        return { risk: "write", reason: `${i.method} on ${i.api}` };
      },
      run: async (i, ctx) => {
        const r = await callApi(userId, get(i.api), i, ctx.signal);
        return { content: `${r.summary}\n\n${clip(r.body, 40_000)}`, isError: !r.ok };
      },
    }),
  ];
}

/** Skills baked into the studio image (/opt/skills): list them, then load one before doing that kind of work. */
export function skillTools(project: ProjectContext): ToolSpec[] {
  const { gateway, envId } = project;
  return [
    zodTool({
      name: "use_skill",
      description:
        "Load a skill (a tested playbook with scripts) from this environment: /opt/skills (built in) or /opt/server-skills (added on this server). Without a name: the list of skills " +
        "with what each is for. With a name: its SKILL.md, which you then follow. With file: another file of that skill, " +
        "such as references/<topic>.md that SKILL.md points to. Load the matching skill before documents (docx/pdf/pptx/xlsx), frontend design, " +
        "web app testing, MCP servers, Claude API, video, animation or marketing work.",
      schema: z.object({
        name: z.string().optional().describe("Skill name from the list, e.g. pdf, frontend-design, hyperframes, reverse-engineer-marketing"),
        file: z.string().optional().describe("A file inside the skill, relative to its folder, e.g. references/captions.md"),
      }),
      classify: () => ({ risk: "read" }),
      run: async (i, ctx) => {
        let command: string;
        try {
          command = skillCommand(i.name, i.file);
        } catch (e) {
          return { content: (e as Error).message, isError: true };
        }
        let out = "";
        let code: number | null = null;
        for await (const f of gateway.exec(envId, { command, timeoutSec: 30 }, ctx.signal)) {
          if (f.type === "stdout" || f.type === "stderr") out += f.data;
          else if (f.type === "exit") code = f.code;
          else if (f.type === "error") return { content: f.message, isError: true };
        }
        if (code !== 0)
          return {
            content: i.name
              ? `No such skill file: ${i.name}/${i.file ?? "SKILL.md"}. Call use_skill without a name for the list.`
              : "This environment has no skills (/opt/skills and /opt/server-skills are missing).",
            isError: true,
          };
        if (!i.name) return { content: clip(out, 60_000) };
        const nl = out.indexOf("\n");
        const folder = out.slice("folder: ".length, nl);
        return { content: `Skill ${i.name} (folder ${folder}; its scripts run from there)\n\n${clip(out.slice(nl + 1), 60_000)}` };
      },
    }),
  ];
}

/**
 * Ask the user for a key, token or password through a secure form in the chat (never in a message). The value is saved
 * encrypted under the name; project commands get it as an environment variable. The model never sees it.
 */
export function secretTools(saved: string[]): ToolSpec[] {
  return [
    zodTool({
      name: "request_secret",
      description:
        "Ask the user for an API key, token or password the task needs. A secure form appears in the chat; the value is saved " +
        "encrypted as an environment variable with this name and you never see it. Use this instead of asking the user to paste a key in a message. " +
        "After calling it, stop and wait: the user tells you when it is saved. " +
        (saved.length ? `Already saved: ${saved.map((n) => `$${n}`).join(", ")}.` : "No secrets are saved yet."),
      schema: z.object({
        name: z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/).describe("Environment-variable name, e.g. STRIPE_SECRET_KEY"),
        reason: z.string().min(1).max(300).describe("One sentence: what it unlocks, e.g. 'to create the Stripe products you asked for'"),
        where: z.string().max(200).optional().describe("Where the user gets it, e.g. 'Stripe dashboard → Developers → API keys'"),
      }),
      classify: () => ({ risk: "read" }),
      run: async (i) => ({
        content: saved.includes(i.name)
          ? `$${i.name} is already saved (the form lets the user replace it). Ask them to tell you when they're done, then use $${i.name} in run_command.`
          : `A secure form for $${i.name} is now showing in the chat. Stop here and wait for the user to say it's saved; then use $${i.name} in run_command.`,
      }),
    }),
  ];
}

/** The line a generate_image / generate_video result carries for each file, which the chat turns into a picture or player. */
export const mediaLine = (m: SavedMedia) => `[media ${m.kind} ${m.id}]`;

/**
 * Photos the user attached in this chat, newest first (1 = the latest), plus earlier generated images by id: the
 * inputs for editing a photo or animating it, as data: URLs.
 */
async function inputImages(userId: string, threadId: string | null, numbers: number[] = [], mediaIds: string[] = []): Promise<string[]> {
  const out: string[] = [];
  if (numbers.length) {
    if (!threadId) throw new Error("There are no attached photos here; pass media_ids of earlier images instead.");
    const rows = await db
      .select({ native: schema.messages.native })
      .from(schema.messages)
      .where(and(eq(schema.messages.threadId, threadId), eq(schema.messages.role, "user")))
      .orderBy(desc(schema.messages.seq))
      .limit(50);
    const attached: string[] = [];
    for (const r of rows) {
      const content = (r.native as { content?: unknown }).content;
      if (!Array.isArray(content)) continue;
      for (const b of content as Array<{ type?: string; source?: { type?: string; media_type?: string; data?: string } }>) {
        if (b.type === "image" && b.source?.type === "base64" && b.source.data) attached.push(`data:${b.source.media_type};base64,${b.source.data}`);
      }
    }
    for (const n of numbers) {
      const img = attached[n - 1];
      if (!img) throw new Error(attached.length ? `There is no attached photo number ${n}: this chat has ${attached.length}.` : "No photo is attached in this chat: ask the user to attach one with +.");
      out.push(img);
    }
  }
  if (mediaIds.length) {
    const rows = await db
      .select()
      .from(schema.media)
      .where(and(eq(schema.media.userId, userId), inArray(schema.media.id, mediaIds), eq(schema.media.kind, "image")));
    for (const id of mediaIds) {
      const m = rows.find((r) => r.id === id);
      if (!m) throw new Error(`No image ${id} from this account.`);
      out.push(`data:${m.mimeType};base64,${m.bytes.toString("base64")}`);
    }
  }
  return out;
}

/** generate_image and generate_video, through the user's connected APIs that offer those models. */
export function mediaTools(userId: string, threadId: string | null, sources: MediaSource[]): ToolSpec[] {
  const list = (kind: "image" | "video") =>
    sources
      .filter((s) => s[kind].length)
      .map((s) => `${s.label}: ${s[kind].join(", ")}`)
      .join("; ");
  const images = list("image");
  const videos = list("video");
  const photoInputs = {
    input_images: z
      .array(z.number().int().min(1).max(50))
      .max(4)
      .optional()
      .describe("Photos the user attached in this chat to start from: 1 = the most recent, 2 = the one before, and so on"),
    media_ids: z.array(z.string().uuid()).max(4).optional().describe("Images made earlier in this chat (the id in their [media image <id>] line)"),
  };
  const specs: ToolSpec[] = [];
  if (images) {
    specs.push(
      zodTool({
        name: "generate_image",
        description:
          `Make an image from a prompt, or edit the user's photo (input_images) or an earlier image (media_ids), with an image model on the user's connected API. Models: ${images}. ` +
          "The result appears in the chat. Write a detailed visual prompt (subject, setting, style, light, framing); for edits, say exactly what changes and what stays the same (face, pose, background). Paid per image.",
        schema: z.object({
          prompt: z.string().min(1).max(4000),
          model: z.string().optional().describe("One of the models above; default: the first"),
          aspect_ratio: z.string().optional().describe("e.g. 1:1, 9:16 (phone/reel), 16:9, 4:3, 3:4"),
          n: z.number().int().min(1).max(4).optional().describe("How many variations (each is paid)"),
          ...photoInputs,
        }),
        classify: (i) => ({ risk: "write", reason: `Makes ${i.n ?? 1} image${(i.n ?? 1) > 1 ? "s" : ""} with ${i.model ?? "the default image model"} (paid)` }),
        run: async (i, ctx) => {
          try {
            const { source, model } = pickSource(sources, "image", i.model);
            const inputs = await inputImages(userId, threadId, i.input_images, i.media_ids);
            const saved = await generateImages(userId, threadId, source, { prompt: i.prompt, model, images: inputs, aspectRatio: i.aspect_ratio, n: i.n }, ctx.signal);
            return { content: `Made ${saved.length} image${saved.length > 1 ? "s" : ""} with ${model} (${source.label}), shown to the user:\n${saved.map(mediaLine).join("\n")}` };
          } catch (e) {
            return { content: (e as Error).message, isError: true };
          }
        },
      }),
    );
  }
  if (videos) {
    specs.push(
      zodTool({
        name: "generate_video",
        description:
          `Make a short video from a prompt, optionally starting from the user's photo (input_images) or an earlier image (media_ids) as the first frame, with a video model on the user's connected API. Models: ${videos}. ` +
          "Takes from about a minute to several minutes; the video appears in the chat. Describe the motion, camera, mood and any speech or sound. " +
          "Paid per second (Seedance and Veo cost far more than Grok Imagine): tell the user the model, length and resolution before calling.",
        schema: z.object({
          prompt: z.string().min(1).max(4000),
          model: z.string().optional().describe("One of the models above; default: the first"),
          duration: z.number().int().min(1).max(30).optional().describe("Seconds (Grok Imagine 1-15, default 6; Seedance 4-15)"),
          aspect_ratio: z.string().optional().describe("e.g. 9:16 for a reel, 16:9, 1:1"),
          resolution: z.enum(["480p", "720p", "1080p"]).optional(),
          input_images: photoInputs.input_images.describe("One attached photo to use as the first frame: 1 = the most recent"),
          media_ids: photoInputs.media_ids.describe("One earlier image (its id) to use as the first frame"),
        }),
        classify: (i) => ({
          risk: "write",
          reason: `Makes a ${i.duration ?? 6} s ${i.resolution ?? ""} video with ${i.model ?? "the default video model"} (paid per second)`.replace(/\s+/g, " "),
        }),
        run: async (i, ctx) => {
          try {
            const { source, model } = pickSource(sources, "video", i.model);
            const [image] = await inputImages(userId, threadId, i.input_images?.slice(0, 1), i.media_ids?.slice(0, 1));
            let last = "";
            const saved = await generateVideo(
              userId,
              threadId,
              source,
              { prompt: i.prompt, model, image, duration: i.duration, aspectRatio: i.aspect_ratio, resolution: i.resolution },
              {
                signal: ctx.signal,
                onProgress: (pct, status) => {
                  const line = pct !== null ? `${status} ${pct}%` : status;
                  if (line !== last) ctx.emit({ type: "command_output", toolCallId: ctx.toolCallId, stream: "stdout", data: `${line}\n` });
                  last = line;
                },
              },
            );
            return { content: `Made a video with ${model} (${source.label}), shown to the user:\n${mediaLine(saved)}` };
          } catch (e) {
            return { content: (e as Error).message, isError: true };
          }
        },
      }),
    );
  }
  return specs;
}

/** remember / forget: notes about the user that every chat reads. */
export function memoryTools(userId: string): ToolSpec[] {
  return [
    zodTool({
      name: "remember",
      description:
        "Save a short note about the user that you'll see in every future chat: their name, job, preferences, projects, how they like answers, standing instructions. " +
        "Use it when they tell you something lasting about themselves or ask you to remember something. One fact per note, written in the third person. Never save keys, passwords or other secrets.",
      schema: z.object({ text: z.string().min(1).max(500).describe("e.g. 'Runs a bakery in Pune; prefers answers in short bullet points'") }),
      classify: () => ({ risk: "read", autoApprove: true }),
      run: async (i, ctx) => {
        if (/\b(sk-|ghp_|xox[bp]-|AKIA)[A-Za-z0-9_-]{8,}|password\s*[:=]/i.test(i.text)) return { content: "Not saved: it looks like a secret.", isError: true };
        try {
          const m = await addMemory(ctx.userId, i.text);
          return { content: `Remembered (id ${m.id}).` };
        } catch (e) {
          return { content: (e as Error).message, isError: true };
        }
      },
    }),
    zodTool({
      name: "forget",
      description: "Delete a saved note about the user (by the id shown in your memory list), when they ask you to forget it or it's out of date.",
      schema: z.object({ id: z.string().uuid() }),
      classify: () => ({ risk: "read", autoApprove: true }),
      run: async (i, ctx) => ((await deleteMemory(ctx.userId, i.id)) ? { content: "Forgotten." } : { content: "No such note.", isError: true }),
    }),
  ];
}

/** read_webpage: for APIs without Anthropic's web fetch (other providers, or proxies that refuse server tools). */
export function webpageTools(): ToolSpec[] {
  return [
    zodTool({
      name: "read_webpage",
      description:
        "Read a public web page or file (HTML, text, JSON, Markdown) and get its text. Use it for links the user shares, docs, articles and anything you need to check rather than guess.",
      schema: z.object({ url: z.string().url() }),
      classify: () => ({ risk: "read", autoApprove: true }),
      run: async (i, ctx) => {
        try {
          const url = await assertSafeOutboundUrl(i.url);
          const r = await fetch(url, {
            headers: { "user-agent": "Mozilla/5.0 (compatible; RelayDock assistant)", accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5" },
            redirect: "follow",
            signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]),
          });
          if (r.redirected) await assertSafeOutboundUrl(r.url);
          const type = r.headers.get("content-type") ?? "";
          if (!/text|json|xml|markdown|javascript/i.test(type)) return { content: `${r.status}: ${type || "unknown type"} — not a text page.`, isError: true };
          const raw = (await r.text()).slice(0, 2_000_000);
          const text = /html/i.test(type) ? htmlToText(raw) : raw;
          return { content: clip(`${r.status} ${r.url}\n\n${text}`), isError: !r.ok };
        } catch (e) {
          return { content: `Couldn't read ${i.url}: ${(e as Error).message}`, isError: true };
        }
      },
    }),
  ];
}
