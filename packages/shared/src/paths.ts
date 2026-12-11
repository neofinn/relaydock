import { posix } from "node:path";

export const WORKSPACE_ROOT = "/workspace";

/**
 * Resolve a user/model-supplied path against the workspace root and reject
 * anything that escapes it. Returns an absolute POSIX path.
 */
export function resolveWorkspacePath(input: string, root = WORKSPACE_ROOT): string {
  if (input.includes("\0")) throw new Error("Path contains NUL byte");
  const abs = posix.resolve(root, input.startsWith("/") ? input : posix.join(root, input));
  if (abs !== root && !abs.startsWith(root + "/")) {
    throw new Error(`Path escapes the workspace: ${input}`);
  }
  return abs;
}
