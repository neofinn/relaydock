import { describe, expect, it } from "vitest";
import { findSecrets, redactSecrets } from "./secret-scan";

describe("findSecrets", () => {
  it("recognises well-known key formats", () => {
    const gh = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
    const ant = "sk-ant-api03-" + "x".repeat(10) + "Y7z8W9v0U1t2S3r4";
    const s = findSecrets(`here is my token ${gh} and the claude key ${ant}`);
    expect(s.map((x) => x.name).sort()).toEqual(["ANTHROPIC_API_KEY", "GITHUB_TOKEN"]);
    expect(s.find((x) => x.name === "GITHUB_TOKEN")?.value).toBe(gh);
  });

  it("reads NAME=value assignments", () => {
    const s = findSecrets("STRIPE_API_KEY=abcd1234efgh5678\npassword: hunter2hunter2");
    expect(s).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "STRIPE_API_KEY", value: "abcd1234efgh5678" }),
        expect.objectContaining({ name: "PASSWORD", value: "hunter2hunter2", service: "password" }),
      ]),
    );
  });

  it("finds a long random token on its own", () => {
    const k = "Qm9vT2xLp3Zx7Rt5Yb1Nc8Vd2Hs6Jk4Fa0Wq";
    expect(findSecrets(`use this ${k} for the scalemax api`)[0]).toMatchObject({ value: k, name: "API_KEY" });
  });

  it("leaves ordinary text, commit shas, UUIDs and URLs alone", () => {
    expect(findSecrets("please fix the login bug and run the tests")).toEqual([]);
    expect(findSecrets("commit 9db3afe1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7 broke it")).toEqual([]);
    expect(findSecrets("project 123e4567-e89b-12d3-a456-426614174000")).toEqual([]);
    expect(findSecrets("see https://example.com/a/Qm9vT2xLp3Zx7Rt5Yb1Nc8Vd2Hs6Jk4Fa0Wq")).toEqual([]);
    expect(findSecrets("API_KEY=your_api_key_here and TOKEN=${TOKEN}")).toEqual([]);
  });

  it("names repeated kinds uniquely", () => {
    const a = "ghp_" + "A".repeat(18) + "1".repeat(18);
    const b = "ghp_" + "B".repeat(18) + "2".repeat(18);
    expect(findSecrets(`${a} ${b}`).map((x) => x.name).sort()).toEqual(["GITHUB_TOKEN", "GITHUB_TOKEN_2"]);
  });
});

describe("redactSecrets", () => {
  it("swaps each value for its name", () => {
    expect(redactSecrets("key abc123secret456 ok", [{ value: "abc123secret456", name: "MY_KEY" }])).toBe("key $MY_KEY ok");
  });
});
