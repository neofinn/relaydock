import { describe, expect, it } from "vitest";
import { resolveWorkspacePath } from "./paths.js";
import { sign, verify } from "./signing.js";
import { GitCloneRequest } from "./protocol.js";

describe("resolveWorkspacePath", () => {
  it("resolves relative and absolute paths inside /workspace", () => {
    expect(resolveWorkspacePath("src/a.ts")).toBe("/workspace/src/a.ts");
    expect(resolveWorkspacePath("/workspace/x")).toBe("/workspace/x");
    expect(resolveWorkspacePath(".")).toBe("/workspace");
  });
  it("rejects escapes", () => {
    expect(() => resolveWorkspacePath("../etc/passwd")).toThrow();
    expect(() => resolveWorkspacePath("/etc/passwd")).toThrow();
    expect(() => resolveWorkspacePath("/workspace-evil/x")).toThrow();
    expect(() => resolveWorkspacePath("a/../../b")).toThrow();
  });
});

describe("signing", () => {
  const secret = "s".repeat(32);
  const nonce = "abcdefghijklmnop";
  it("round-trips", () => {
    const ts = String(Date.now());
    const sig = sign(secret, ts, nonce, "POST", "/v1/environments", '{"a":1}');
    expect(verify(secret, { ts, nonce, signature: sig }, "POST", "/v1/environments", '{"a":1}')).toEqual({ ok: true });
  });
  it("rejects tampered body, path, stale ts", () => {
    const ts = String(Date.now());
    const sig = sign(secret, ts, nonce, "POST", "/p", "x");
    expect(verify(secret, { ts, nonce, signature: sig }, "POST", "/p", "y").ok).toBe(false);
    expect(verify(secret, { ts, nonce, signature: sig }, "POST", "/q", "x").ok).toBe(false);
    const old = String(Date.now() - 10 * 60 * 1000);
    const sig2 = sign(secret, old, nonce, "GET", "/p", "");
    expect(verify(secret, { ts: old, nonce, signature: sig2 }, "GET", "/p", "").ok).toBe(false);
  });
});

describe("GitCloneRequest", () => {
  it("only allows https", () => {
    expect(GitCloneRequest.safeParse({ url: "https://github.com/a/b.git" }).success).toBe(true);
    expect(GitCloneRequest.safeParse({ url: "file:///etc" }).success).toBe(false);
    expect(GitCloneRequest.safeParse({ url: "ssh://git@github.com/a/b" }).success).toBe(false);
  });
});
