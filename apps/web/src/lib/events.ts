/** Types shared by the server agent runner and the client UI. Client-safe. */

export type Risk = "read" | "write" | "destructive";
export type ToolCallStatus = "pending_approval" | "approved" | "denied" | "running" | "succeeded" | "failed";
export type ThreadStatus = "idle" | "running" | "awaiting_approval" | "error";

export interface ToolCallView {
  id: string;
  toolUseId: string;
  name: string;
  title: string;
  input: unknown;
  risk: Risk;
  reason: string | null;
  status: ToolCallStatus;
  result: string | null;
  isError: boolean;
  inputError: string | null;
  /** Command log output, for run_command / git tools. */
  output: string | null;
  exitCode: number | null;
}

export type TimelineItem =
  | { kind: "user"; id: string; text: string; images?: string[] }
  | { kind: "assistant"; id: string; text: string; thinking: string }
  | { kind: "tool"; id: string; call: ToolCallView }
  | { kind: "notice"; id: string; text: string };

export type RunEvent =
  | { type: "turn_start" }
  | { type: "text_delta"; text: string }
  | { type: "thinking_delta"; text: string }
  | { type: "tool_input_start"; toolUseId: string; name: string }
  | { type: "message_saved" }
  | { type: "tool_call"; call: ToolCallView }
  | { type: "command_output"; toolCallId: string; stream: "stdout" | "stderr"; data: string }
  | { type: "status"; status: ThreadStatus; error?: string | null }
  | { type: "notice"; text: string }
  /** Messages waiting for the current run to finish. */
  | { type: "queue"; items: QueuedView[] };

export interface QueuedView {
  id: string;
  text: string;
  images: number;
}

export const TOOL_LABELS: Record<string, string> = {
  list_files: "List files",
  read_file: "Read file",
  write_file: "Write file",
  edit_file: "Edit file",
  run_command: "Run command",
  git_clone: "Clone repository",
  git_push: "Push branch",
  github_list_repos: "List GitHub repos",
  github_read_file: "Read GitHub file",
  github_create_pull_request: "Open pull request",
  github_create_issue: "Open issue",
  server_run_command: "Server command",
  server_read_file: "Read server file",
  api_docs: "Read API docs",
  api_request: "API request",
  show_file: "Show file",
  remember: "Remember",
  forget: "Forget",
  read_webpage: "Read page",
  browser: "Browser",
  generate_image: "Make image",
  generate_video: "Make video",
  request_secret: "Ask for a key",
};

/** The key a request_secret call asked the user for (a secure form shows in the chat). */
export function requestedSecret(call: { name: string; input: unknown; status: string }): { name: string; reason: string; where: string } | null {
  if (call.name !== "request_secret" || call.status !== "succeeded") return null;
  const i = (call.input ?? {}) as { name?: unknown; reason?: unknown; where?: unknown };
  if (typeof i.name !== "string" || !i.name) return null;
  return { name: i.name, reason: typeof i.reason === "string" ? i.reason : "", where: typeof i.where === "string" ? i.where : "" };
}

/** The file a show_file call put in the chat (path in /workspace, and an optional caption). */
export function shownFile(call: { name: string; input: unknown; status: string }): { path: string; caption: string } | null {
  if (call.name !== "show_file" || call.status !== "succeeded") return null;
  const i = (call.input ?? {}) as { path?: unknown; caption?: unknown };
  if (typeof i.path !== "string" || !i.path) return null;
  return { path: i.path, caption: typeof i.caption === "string" ? i.caption : "" };
}

/** The images and videos a generate_image / generate_video call made ([media <kind> <id>] lines in its result). */
export function generatedMedia(call: { name: string; status: string; result: string | null }): Array<{ kind: "image" | "video"; id: string }> {
  if ((call.name !== "generate_image" && call.name !== "generate_video") || call.status !== "succeeded" || !call.result) return [];
  return [...call.result.matchAll(/\[media (image|video) ([0-9a-f-]{36})\]/g)].map((m) => ({ kind: m[1] as "image" | "video", id: m[2]! }));
}

export function toolTitle(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof i[k] === "string" ? (i[k] as string) : "");
  switch (name) {
    case "run_command":
      return s("command");
    case "server_run_command":
      return `Server: ${s("command")}`;
    case "server_read_file":
      return `Server file: ${s("path")}`;
    case "api_docs":
      return `${s("api")} docs${s("query") ? `: ${s("query")}` : ""}`;
    case "api_request":
      return `${s("api")}: ${s("method") || "GET"} ${s("path")}`;
    case "read_file":
    case "write_file":
    case "edit_file":
      return `${TOOL_LABELS[name]}: ${s("path")}`;
    case "list_files":
      return `List ${s("path") || "."}`;
    case "show_file":
      return `Show ${s("path")}`;
    case "remember":
      return `Remember: ${s("text").slice(0, 80)}`;
    case "forget":
      return "Forget a note";
    case "browser": {
      const a = s("action");
      if (a === "open") return `Browser: open ${s("url").replace(/^https?:\/\//, "").slice(0, 70)}`;
      if (a === "fill" || a === "type") return `Browser: type "${s("text").slice(0, 50)}"`;
      if (a === "click") return `Browser: click ${s("ref")}`;
      if (a === "press") return `Browser: press ${s("key")}`;
      return `Browser: ${a}`;
    }
    case "read_webpage":
      return `Read ${s("url").replace(/^https?:\/\//, "").slice(0, 70)}`;
    case "generate_image":
    case "generate_video":
      return `${TOOL_LABELS[name]}${s("model") ? ` · ${s("model")}` : ""}: ${s("prompt").slice(0, 80)}`;
    case "request_secret":
      return `Ask for $${s("name")}`;
    case "use_skill":
      return s("name") ? `Skill: ${s("name")}${s("file") ? ` · ${s("file")}` : ""}` : "List skills";
    case "git_clone":
      return `Clone ${s("url")}`;
    case "git_push":
      return `Push ${s("branch") || "current branch"} in ${s("dir") || "."}`;
    case "github_create_pull_request":
      return `Open PR "${s("title")}" on ${s("owner")}/${s("repo")}`;
    case "github_create_issue":
      return `Open issue "${s("title")}" on ${s("owner")}/${s("repo")}`;
    case "github_read_file":
      return `Read ${s("owner")}/${s("repo")}/${s("path")}`;
    default:
      if (name.startsWith("mcp_")) return name.split("__").slice(1).join(" · ") || name;
      return TOOL_LABELS[name] ?? name;
  }
}
