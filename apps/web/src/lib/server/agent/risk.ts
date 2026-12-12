import type { Risk } from "@/lib/events";

const DESTRUCTIVE: Array<[RegExp, string]> = [
  [/\brm\s+(-[a-zA-Z]*[rRf][a-zA-Z]*|--recursive|--force)\b/, "recursive/forced delete"],
  [/\bgit\s+push\b[^\n]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s--delete\b|\s--mirror\b|\s\+\S)/, "force push / remote delete"],
  [/\bgit\s+reset\s+--hard\b/, "discards local changes"],
  [/\bgit\s+clean\s+-[a-zA-Z]*[fdx]/, "deletes untracked files"],
  [/\bgit\s+(branch\s+-D|checkout\s+--\s|restore\b|stash\s+(drop|clear))/, "discards work"],
  [/\b(mkfs|shred|wipefs)\b|\bdd\s+[^\n]*\bof=/, "disk-level write"],
  [/\b(chmod|chown)\s+-R\b/, "recursive permission change"],
  [/\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/, "pipes remote script to a shell"],
  [/\b(drop\s+(database|table|schema)|truncate\s+table)\b/i, "destroys database data"],
  [/\bkill(all)?\s+-9\b|\bpkill\b/, "kills processes"],
  [/:\(\)\s*\{/, "fork bomb"],
  [/\bfind\b[^\n]*\s-delete\b/, "bulk delete"],
];

const READ_ONLY_COMMANDS = new Set([
  "ls", "cat", "head", "tail", "wc", "pwd", "echo", "grep", "rg", "egrep", "fgrep", "tree", "stat", "file", "du", "df",
  "which", "whoami", "id", "uname", "date", "env", "printenv", "sort", "uniq", "cut", "tr", "less", "diff", "jq",
  "basename", "dirname", "realpath", "readlink", "true", "nl", "column", "md5sum", "sha256sum",
]);
const READ_ONLY_GIT = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "blame", "describe", "shortlog", "remote", "branch", "tag", "config"]);
const VERSION_ONLY = /^(node|npm|pnpm|yarn|python3?|pip3?|go|cargo|rustc|java|ruby|deno|bun)\s+(--version|-v|-V|version)$/;

function segmentIsReadOnly(seg: string): boolean {
  const words = seg.trim().split(/\s+/);
  const cmd = words[0] ?? "";
  if (!cmd) return true;
  if (VERSION_ONLY.test(seg.trim())) return true;
  if (cmd === "git") {
    const sub = words.find((w, i) => i > 0 && !w.startsWith("-")) ?? "";
    if (!READ_ONLY_GIT.has(sub)) return false;
    if (sub === "branch" || sub === "tag") return words.slice(2).every((w) => ["-a", "-r", "-v", "-vv", "--list", "-l"].includes(w));
    if (sub === "remote") return words.slice(2).every((w) => w === "-v");
    if (sub === "config") return words.includes("--get") || words.includes("--list") || words.includes("-l");
    return true;
  }
  if (cmd === "find") return !/\s-(exec|execdir|ok|delete|fprint)/.test(seg);
  return READ_ONLY_COMMANDS.has(cmd);
}

/**
 * Classify a shell command. Read-only commands run without approval; everything
 * else needs the user's approval, and destructive patterns are flagged loudly.
 * Conservative by design: anything not provably read-only counts as a write.
 */
export function classifyCommand(command: string): { risk: Risk; reason: string | null } {
  for (const [re, why] of DESTRUCTIVE) if (re.test(command)) return { risk: "destructive", reason: why };
  // Any redirection, substitution or background job means we cannot prove it is read-only.
  if (/[>`]|\$\(|<\(|&\s*$|(^|[^&])&([^&]|$)/.test(command.replace(/2>&1/g, ""))) {
    return { risk: "write", reason: null };
  }
  const segments = command.split(/\|\||&&|;|\||\n/);
  return segments.every(segmentIsReadOnly) ? { risk: "read", reason: null } : { risk: "write", reason: null };
}
