import "server-only";
import { z } from "zod";
import { eq } from "drizzle-orm";
import type { Risk, RunEvent } from "@/lib/events";
import { db, schema } from "../db";
import { GatewayClient } from "../gateway-client";
import { gh, isGithubUrl, type RepoSummary } from "../github";
import type { McpConnection } from "../mcp";
import { classifyCommand } from "./risk";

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

function zodTool<S extends z.ZodType>(def: {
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
  project: ProjectContext,
  ctx: ToolContext,
  label: string,
  frames: AsyncIterable<import("@relaydock/shared").ExecFrame>,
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
        output += f.data;
        ctx.emit({ type: "command_output", toolCallId: ctx.toolCallId, stream: f.type, data: f.data });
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

export function environmentTools(project: ProjectContext, githubToken: string | null): ToolSpec[] {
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
        "Run a shell command (sh -c) in the project's isolated Docker environment, working directory /workspace. Read-only commands run immediately; anything else waits for the user's approval. Output is streamed to the user's command log.",
      schema: z.object({
        command: z.string().min(1),
        cwd: z.string().optional().describe("Working directory relative to /workspace"),
        timeout_sec: z.number().int().min(1).max(3600).default(300),
      }),
      classify: (i) => classifyCommand(i.command),
      run: (i, ctx) =>
        streamCommand(project, ctx, i.command, gateway.exec(envId, { command: i.command, cwd: i.cwd, timeoutSec: i.timeout_sec }, ctx.signal)),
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
