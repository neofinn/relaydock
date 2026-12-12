// Scripted mock model servers + MCP server for end-to-end tests (no real API keys needed).
//   Anthropic Messages API (SSE)   http://127.0.0.1:$PORT/anthropic/v1/messages
//   OpenAI-compatible (SSE)        http://127.0.0.1:$PORT/openai/v1/chat/completions
//   MCP (Streamable HTTP)          http://127.0.0.1:$PORT/mcp
// Script: turn 1 -> run_command "ls -la" (read, auto-runs) ; turn 2 -> write_file (needs approval)
//         turn 3 -> mcp tool call ; turn 4 -> final text.
import http from "node:http";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../package.json", import.meta.url));
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { z } = require("zod");

const PORT = Number(process.env.MOCK_PORT ?? 4010);
export const requests = [];

function script(turn, toolNames) {
  const mcpTool = toolNames.find((n) => n.startsWith("mcp_") && n.endsWith("__get_weather"));
  if (turn === 0) return { text: "Let me look at the workspace.", tool: { name: "run_command", input: { command: "ls -la" } } };
  if (turn === 1) return { text: "Now I'll create a file.", tool: { name: "write_file", input: { path: "hello.txt", content: "hello from relaydock\n" } } };
  if (turn === 2 && mcpTool) return { text: "Checking the connector.", tool: { name: mcpTool, input: { city: "Paris" } } };
  return { text: "All done: I listed the workspace, wrote **hello.txt**, and checked the weather." };
}

function anthropic(body, res) {
  const turn = body.messages.filter((m) => m.role === "assistant").length;
  const s = script(turn, (body.tools ?? []).map((t) => t.name));
  res.writeHead(200, { "content-type": "text/event-stream" });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev("message_start", { message: { id: `msg_${turn}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
  ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  for (const w of s.text.split(/(?<= )/)) ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: w } });
  ev("content_block_stop", { index: 0 });
  if (s.tool) {
    ev("content_block_start", { index: 1, content_block: { type: "tool_use", id: `toolu_${turn}`, name: s.tool.name, input: {} } });
    const json = JSON.stringify(s.tool.input);
    ev("content_block_delta", { index: 1, delta: { type: "input_json_delta", partial_json: json.slice(0, 5) } });
    ev("content_block_delta", { index: 1, delta: { type: "input_json_delta", partial_json: json.slice(5) } });
    ev("content_block_stop", { index: 1 });
  }
  ev("message_delta", { delta: { stop_reason: s.tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
  ev("message_stop", {});
  res.end();
}

function openai(body, res) {
  const turn = body.messages.filter((m) => m.role === "assistant").length;
  const s = script(turn, (body.tools ?? []).map((t) => t.function.name));
  res.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (delta, finish = null) =>
    res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  chunk({ role: "assistant", content: "" });
  for (const w of s.text.split(/(?<= )/)) chunk({ content: w });
  if (s.tool) {
    const args = JSON.stringify(s.tool.input);
    chunk({ tool_calls: [{ index: 0, id: `call_${turn}`, type: "function", function: { name: s.tool.name, arguments: "" } }] });
    chunk({ tool_calls: [{ index: 0, function: { arguments: args.slice(0, 4) } }] });
    chunk({ tool_calls: [{ index: 0, function: { arguments: args.slice(4) } }] });
  }
  chunk({}, s.tool ? "tool_calls" : "stop");
  res.write("data: [DONE]\n\n");
  res.end();
}

function mcpServer() {
  const server = new McpServer({ name: "mock-weather", version: "1.0.0" });
  server.registerTool(
    "get_weather",
    { description: "Get the weather for a city", inputSchema: { city: z.string() }, annotations: { readOnlyHint: true } },
    async ({ city }) => ({ content: [{ type: "text", text: `Sunny and 21°C in ${city}` }] }),
  );
  server.registerTool(
    "delete_forecast",
    { description: "Delete a stored forecast", inputSchema: { id: z.string() }, annotations: { destructiveHint: true } },
    async () => ({ content: [{ type: "text", text: "deleted" }] }),
  );
  return server;
}

const srv = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  const body = raw ? JSON.parse(raw) : undefined;
  if (req.url.startsWith("/mcp")) {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const server = mcpServer();
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    return transport.handleRequest(req, res, body);
  }
  requests.push({ url: req.url, headers: req.headers, body });
  if (req.url === "/anthropic/v1/messages") return anthropic(body, res);
  if (req.url === "/openai/v1/chat/completions") return openai(body, res);
  if (req.url.split("?")[0].endsWith("/v1/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(req.url.startsWith("/anthropic") ? { data: [{ id: "claude-opus-5-5", type: "model", display_name: "x", created_at: "2026-01-01T00:00:00Z" }], has_more: false, first_id: "a", last_id: "a" } : { object: "list", data: [{ id: "mock-model", object: "model", created: 0, owned_by: "me" }] }));
  }
  if (req.url === "/_requests") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(requests));
  }
  res.writeHead(404).end();
});
srv.listen(PORT, process.env.MOCK_HOST ?? "127.0.0.1", () => console.log(`mocks on ${PORT}`));
