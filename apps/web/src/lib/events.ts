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
  | { kind: "user"; id: string; text: string }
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
  | { type: "notice"; text: string };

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
};

export function toolTitle(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof i[k] === "string" ? (i[k] as string) : "");
  switch (name) {
    case "run_command":
      return s("command");
    case "read_file":
    case "write_file":
    case "edit_file":
      return `${TOOL_LABELS[name]}: ${s("path")}`;
    case "list_files":
      return `List ${s("path") || "."}`;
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
