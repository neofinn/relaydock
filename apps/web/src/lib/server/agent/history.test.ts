import { describe, expect, it } from "vitest";
import { anthropicToolId, displayMessage, formatOf, historyFor, leanHistory, withoutThinking } from "./history";

// A chat that ran on an Anthropic model: text, thinking, a tool call and its result, then a reply.
const anthropicChat = [
  { role: "user", content: [{ type: "text", text: "List the files" }] },
  {
    role: "assistant",
    content: [
      { type: "thinking", thinking: "I should run ls", signature: "sig" },
      { type: "text", text: "Looking." },
      { type: "tool_use", id: "toolu_01", name: "run_command", input: { command: "ls" } },
    ],
  },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_01", content: "a.txt\nb.txt", is_error: false }] },
  { role: "assistant", content: [{ type: "text", text: "Two files." }] },
];

// The same kind of chat on an OpenAI-compatible model, with an id Anthropic would refuse and a failed tool.
const openaiChat = [
  { role: "user", content: "Read the config" },
  { role: "assistant", content: null, tool_calls: [{ id: "functions.read_file:0", type: "function", function: { name: "read_file", arguments: '{"path":"a.json"}' } }] },
  { role: "tool", tool_call_id: "functions.read_file:0", content: "ERROR: no such file" },
  { role: "assistant", content: "The file is missing." },
];

describe("formatOf", () => {
  it("tells the two formats apart", () => {
    expect(anthropicChat.map(formatOf)).toEqual(["anthropic", "anthropic", "anthropic", "anthropic"]);
    expect(openaiChat.map(formatOf)).toEqual(["openai_compatible", "openai_compatible", "openai_compatible", "openai_compatible"]);
  });
});

describe("historyFor", () => {
  it("passes a chat that never switched through unchanged", () => {
    expect(historyFor(anthropicChat, "anthropic")).toEqual(anthropicChat);
    expect(historyFor(openaiChat, "openai_compatible")).toEqual(openaiChat);
  });

  it("turns an OpenAI chat into Anthropic messages, tool calls and results paired", () => {
    const h = historyFor(openaiChat, "anthropic");
    const id = anthropicToolId("functions.read_file:0");
    expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(h).toEqual([
      { role: "user", content: [{ type: "text", text: "Read the config" }] },
      { role: "assistant", content: [{ type: "tool_use", id, name: "read_file", input: { path: "a.json" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "no such file", is_error: true }] },
      { role: "assistant", content: [{ type: "text", text: "The file is missing." }] },
    ]);
  });

  it("turns an Anthropic chat into OpenAI messages without the thinking", () => {
    expect(historyFor(anthropicChat, "openai_compatible")).toEqual([
      { role: "user", content: "List the files" },
      {
        role: "assistant",
        content: "Looking.",
        tool_calls: [{ id: "toolu_01", type: "function", function: { name: "run_command", arguments: '{"command":"ls"}' } }],
      },
      { role: "tool", tool_call_id: "toolu_01", content: "a.txt\nb.txt" },
      { role: "assistant", content: "Two files." },
    ]);
  });

  it("puts tool results before a user's text in the same message", () => {
    const h = historyFor(
      [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "denied" }], is_error: true }, { type: "text", text: "Do it differently" }] }],
      "openai_compatible",
    );
    expect(h).toEqual([
      { role: "tool", tool_call_id: "t1", content: "ERROR: denied" },
      { role: "user", content: "Do it differently" },
    ]);
  });

  it("keeps a mixed chat consistent after a switch (results written by the new provider pair with old calls)", () => {
    // Started on OpenAI, a call was pending when the user switched to Anthropic; Anthropic wrote the result natively.
    const mixed = [
      ...openaiChat.slice(0, 2),
      { role: "user", content: [{ type: "tool_result", tool_use_id: "functions.read_file:0", content: "{}", is_error: false }] },
    ];
    const h = historyFor(mixed, "anthropic");
    const use = (h[1]!.content as Array<{ id: string }>)[0]!.id;
    const result = (h[2]!.content as Array<{ tool_use_id: string }>)[0]!.tool_use_id;
    expect(result).toBe(use);
  });

  it("never sends this app's notes to a provider", () => {
    const m = withoutThinking(anthropicChat[1])!;
    expect(historyFor([m], "anthropic")[0]).not.toHaveProperty("_thinking");
    expect(historyFor([m], "openai_compatible")[0]).not.toHaveProperty("_thinking");
  });

  it("handles arguments that are not JSON and empty messages", () => {
    const h = historyFor(
      [{ role: "user", content: "" }, { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "x", arguments: "{oops" } }] }],
      "anthropic",
    );
    expect(h[0]).toEqual({ role: "user", content: [{ type: "text", text: "(empty message)" }] });
    expect((h[1]!.content as Array<{ input: unknown }>)[0]!.input).toEqual({ _unparsed_arguments: "{oops" });
  });
});

describe("withoutThinking", () => {
  it("sets the signed thinking aside but keeps it for display", () => {
    const m = withoutThinking(anthropicChat[1])!;
    expect((m.content as Array<{ type: string }>).map((b) => b.type)).toEqual(["text", "tool_use"]);
    expect(displayMessage(m)).toMatchObject({ role: "assistant", text: "Looking.", thinking: "I should run ls", toolUseIds: ["toolu_01"] });
    expect(withoutThinking(m)).toBeNull();
    expect(withoutThinking(anthropicChat[0])).toBeNull();
    expect(withoutThinking(openaiChat[1])).toBeNull();
  });
  it("leaves a placeholder when a message was only thinking, hidden in the chat", () => {
    const m = withoutThinking({ role: "assistant", content: [{ type: "thinking", thinking: "hmm", signature: "s" }] })!;
    expect(m.content).toEqual([{ type: "text", text: "(thinking only)" }]);
    expect(displayMessage(m)).toMatchObject({ text: "", thinking: "hmm" });
  });
});

describe("displayMessage", () => {
  it("shows either format", () => {
    expect(anthropicChat.map((m) => displayMessage(m).role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(openaiChat.map((m) => displayMessage(m).role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(displayMessage(anthropicChat[1])).toMatchObject({ text: "Looking.", thinking: "I should run ls" });
    expect(displayMessage(openaiChat[1])).toMatchObject({ text: "", toolUseIds: ["functions.read_file:0"] });
  });
});

describe("attached photos", () => {
  const photo = { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJD" } }, { type: "text", text: "What is this?" }] };

  it("pass through unchanged for Anthropic models", () => {
    expect(historyFor([photo], "anthropic")).toEqual([photo]);
  });

  it("become image_url parts for OpenAI-compatible models", () => {
    expect(historyFor([photo], "openai_compatible")).toEqual([
      { role: "user", content: [{ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } }, { type: "text", text: "What is this?" }] },
    ]);
  });

  it("show in the chat as data URLs", () => {
    expect(displayMessage(photo)).toMatchObject({ role: "user", text: "What is this?", images: ["data:image/jpeg;base64,QUJD"] });
  });
});

describe("leanHistory", () => {
  const big = "x".repeat(5000);
  const turn = (i: number) => [
    { role: "user", content: [{ type: "text", text: `request ${i}` }] },
    { role: "assistant", content: [{ type: "thinking", thinking: "hmm", signature: "s" }, { type: "tool_use", id: `t${i}`, name: "server_run_command", input: { command: "ls" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: `t${i}`, content: big }] },
    { role: "assistant", content: [{ type: "text", text: `done ${i}` }] },
  ];
  const chat = (n: number) => Array.from({ length: n }, (_, i) => turn(i + 1)).flat();

  it("keeps the current request untouched and shortens earlier ones", () => {
    const out = leanHistory(chat(3)) as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(out).toHaveLength(12);
    const oldResult = out[2]!.content[0]!.content as string;
    expect(oldResult.length).toBeLessThan(1700);
    expect(oldResult).toContain("characters cut");
    expect(out[1]!.content.some((b) => b.type === "thinking")).toBe(false);
    expect(out[8]).toEqual(chat(3)[8]);
    expect(out[10]).toEqual(chat(3)[10]);
    expect(out[9]!.content[0]!.type).toBe("thinking");
  });

  it("drops old requests in blocks, always starting at a user message", () => {
    expect((leanHistory(chat(12)) as unknown[]).length).toBe(48);
    const at13 = leanHistory(chat(13)) as Array<{ content: Array<{ text?: string }> }>;
    expect(at13[0]!.content[0]!.text).toBe("request 7");
    const at18 = leanHistory(chat(18)) as Array<{ content: Array<{ text?: string }> }>;
    expect(at18[0]!.content[0]!.text).toBe("request 7");
    const at19 = leanHistory(chat(19)) as Array<{ content: Array<{ text?: string }> }>;
    expect(at19[0]!.content[0]!.text).toBe("request 13");
  });

  it("shortens OpenAI-style tool messages", () => {
    const oa = [
      { role: "user", content: "a" },
      { role: "assistant", content: null, tool_calls: [{ id: "c", type: "function", function: { name: "x", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c", content: big },
      { role: "user", content: "b" },
    ];
    const out = leanHistory(oa) as Array<{ content: string }>;
    expect(out[2]!.content.length).toBeLessThan(1700);
    expect(out[3]).toEqual(oa[3]);
  });
});
