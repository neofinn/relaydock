import { beforeAll, describe, expect, it } from "vitest";
import { contentTypeFor, fileLinkToken, parseRange, verifyFileLink } from "./file-links";

beforeAll(() => {
  process.env.RELAYDOCK_MASTER_KEY ??= "test-master-key-0123456789abcdef";
});

describe("file links", () => {
  it("round-trips user and project", () => {
    const { token } = fileLinkToken("u1", "p1");
    expect(verifyFileLink(token)).toEqual({ userId: "u1", projectId: "p1" });
  });
  it("refuses a changed payload or signature", () => {
    const { token } = fileLinkToken("u1", "p1");
    const [payload, sig] = token.split(".");
    const other = Buffer.from(JSON.stringify({ u: "u2", p: "p1", e: 9e9 })).toString("base64url");
    expect(() => verifyFileLink(`${other}.${sig}`)).toThrow();
    expect(() => verifyFileLink(`${payload}.${sig!.slice(0, -2)}AA`)).toThrow();
    expect(() => verifyFileLink(`${payload}`)).toThrow();
  });
  it("expires", () => {
    const { token } = fileLinkToken("u1", "p1", Date.now() - 13 * 3600_000);
    expect(() => verifyFileLink(token)).toThrow(/expired/);
  });
});

describe("parseRange", () => {
  it("handles the usual forms", () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
    expect(parseRange("bytes=90-500", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
  });
  it("rejects what can't be served", () => {
    expect(parseRange("bytes=100-", 100)).toBe("invalid");
    expect(parseRange("bytes=5-2", 100)).toBe("invalid");
    expect(parseRange("bytes=0-1,5-6", 100)).toBe("invalid");
    expect(parseRange("items=0-1", 100)).toBe("invalid");
  });
});

it("serves media and pages with their types", () => {
  expect(contentTypeFor("renders/intro.MP4")).toBe("video/mp4");
  expect(contentTypeFor("site/index.html")).toMatch(/^text\/html/);
  expect(contentTypeFor("a/b")).toBe("application/octet-stream");
});
