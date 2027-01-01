import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ db: {}, schema: {} }));

const { fromOpenAI, modelRef, rememberTurn } = await import("./openclaw-bridge");

describe("OpenClaw bridge", () => {
  it("turns OpenAI messages into RelayDock's, keeping photos, tool calls and results", () => {
    rememberTurn(["call_1"], { key: "p/m", assistant: { role: "assistant", content: [{ type: "thinking", thinking: "t" }] } });
    const { system, messages } = fromOpenAI([
      { role: "system", content: "You are OpenClaw." },
      { role: "developer", content: [{ type: "text", text: "Be brief." }] },
      {
        role: "user",
        content: [
          { type: "text", text: "What is this?" },
          { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } },
          { type: "image_url", image_url: { url: "https://example.com/a.jpg" } },
        ],
      },
      { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "ls", arguments: '{"path":"."}' } }, { id: "call_2", type: "function", function: { name: "read", arguments: "not json" } }] },
      { role: "tool", tool_call_id: "call_1", content: "a.txt" },
      { role: "tool", tool_call_id: "call_2", content: [{ type: "text", text: "hello" }] },
    ]);
    expect(system).toBe("You are OpenClaw.\n\nBe brief.");
    expect(messages[0]).toEqual({ role: "user", text: "What is this?\n(image: https://example.com/a.jpg)", images: [{ media_type: "image/png", data: "iVBORw0KGgo=" }] });
    expect(messages[1]!.tool_calls).toEqual([
      { id: "call_1", name: "ls", arguments: { path: "." } },
      { id: "call_2", name: "read", arguments: {} },
    ]);
    // Claude's own turn (with its thinking) comes back for the tool loop.
    expect(messages[1]!.raw?.key).toBe("p/m");
    expect(messages[2]).toEqual({
      role: "tool",
      tool_results: [
        { call_id: "call_1", name: "ls", content: "a.txt" },
        { call_id: "call_2", name: "read", content: "hello" },
      ],
    });
  });

  it("maps OpenClaw's model and thinking level to RelayDock's model and effort", () => {
    expect(modelRef("default", undefined)).toBeNull();
    expect(modelRef("relaydock/default", "high")).toBe("?effort=high");
    expect(modelRef("abc/gpt-5", "minimal")).toBe("abc/gpt-5?effort=low");
    expect(modelRef("abc/gpt-5", "bogus")).toBe("abc/gpt-5");
  });
});
