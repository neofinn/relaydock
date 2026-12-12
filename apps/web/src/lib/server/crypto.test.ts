import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { hintFor, open, parseMasterKey, seal } from "./crypto";
import { hashPassword, verifyPassword } from "./password";
import { isPrivateAddress } from "./url-guard";

describe("secret vault", () => {
  const key = parseMasterKey(randomBytes(32).toString("base64"));
  it("round-trips with matching AAD", () => {
    const s = seal(key, "sk-ant-secret-value", "u1:s1:provider_api_key");
    expect(s.ciphertext).not.toContain("secret");
    expect(open(key, s, "u1:s1:provider_api_key")).toBe("sk-ant-secret-value");
  });
  it("fails when AAD (row binding) differs or ciphertext is tampered", () => {
    const s = seal(key, "token", "u1:s1:k");
    expect(() => open(key, s, "u2:s1:k")).toThrow();
    const bad = { ...s, ciphertext: Buffer.from("x" + s.ciphertext).toString("base64") };
    expect(() => open(key, bad, "u1:s1:k")).toThrow();
  });
  it("rejects wrong key sizes and accepts hex", () => {
    expect(() => parseMasterKey("abc")).toThrow();
    expect(parseMasterKey("a".repeat(64)).length).toBe(32);
  });
  it("only reveals the last 4 characters", () => {
    expect(hintFor("sk-ant-api03-abcdefgh1234")).toBe("••••1234");
    expect(hintFor("short")).toBe("••••");
  });
});

describe("passwords", () => {
  it("hashes and verifies", async () => {
    const h = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
  });
});

describe("isPrivateAddress", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1", "100.64.0.1"])("%s is private", (ip) =>
    expect(isPrivateAddress(ip)).toBe(true),
  );
  it.each(["8.8.8.8", "140.82.112.3", "2606:4700::1111"])("%s is public", (ip) => expect(isPrivateAddress(ip)).toBe(false));
});
