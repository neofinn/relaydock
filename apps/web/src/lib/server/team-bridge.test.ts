import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {}, schema: {} }));

const { nativeHistory } = await import("./team-bridge");

describe("team photos", () => {
  const msg = { role: "user" as const, text: "What is this?", images: [{ media_type: "image/jpeg", data: "QUJD" }] };

  it("go to Claude models as image blocks", () => {
    const [m] = nativeHistory([msg], "anthropic", "k") as { content: { type: string }[] }[];
    expect(m!.content.map((b) => b.type)).toEqual(["image", "text"]);
  });

  it("go to OpenAI-compatible models as image_url parts", () => {
    const [m] = nativeHistory([msg], "openai_compatible", "k") as { content: { type: string; image_url?: { url: string } }[] }[];
    expect(m!.content[0]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } });
  });

  it("drop anything that isn't a photo", () => {
    const [m] = nativeHistory([{ ...msg, images: [{ media_type: "application/pdf", data: "QQ" }] }], "anthropic", "k") as { content: unknown }[];
    expect(JSON.stringify(m!.content)).not.toContain("image");
    expect(JSON.stringify(m!.content)).toContain("What is this?");
  });
});
