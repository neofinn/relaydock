import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { withSources } from "../history";
import type { DisplayParts, Provider, ProviderToolDef, ProviderSettings, ProviderToolCall, TurnResult } from "./types";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";

/** Models that accept the server-side refusal fallback chain (`fallbacks: "default"`). */
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);

/** Base URLs (or "" for Anthropic's own API) whose server refused the web search / fetch server tools. */
const noWebTools = new Set<string>();

/** Whether chats on this API get Anthropic's web search and web fetch (some proxies refuse server tools). */
export function webToolsAvailable(baseUrl: string | null | undefined) {
  return !noWebTools.has(baseUrl ?? "");
}

const WEB_TOOLS = [
  { type: "web_search_20260318", name: "web_search", max_uses: 8 },
  { type: "web_fetch_20260318", name: "web_fetch", max_uses: 8 },
] as unknown as Anthropic.Beta.BetaToolUnion[];
const SERVER_BLOCKS = new Set(["server_tool_use", "web_search_tool_result", "web_fetch_tool_result", "code_execution_tool_result", "bash_code_execution_tool_result"]);

/** History without server-tool blocks, for a request that doesn't declare those tools. */
function withoutServerBlocks(history: Anthropic.Beta.BetaMessageParam[]): Anthropic.Beta.BetaMessageParam[] {
  return history.map((m) =>
    Array.isArray(m.content) && (m.content as Array<{ type: string }>).some((b) => SERVER_BLOCKS.has(b.type))
      ? ({ ...m, content: (m.content as Array<{ type: string }>).filter((b) => !SERVER_BLOCKS.has(b.type)) } as Anthropic.Beta.BetaMessageParam)
      : m,
  );
}

export function anthropicProvider(s: ProviderSettings): Provider {
  const client = new Anthropic({ apiKey: s.apiKey, baseURL: s.baseUrl || undefined, maxRetries: 2 });
  const effort = (s.options.effort as Effort | undefined) ?? "high";
  const maxTokens = Number(s.options.maxTokens ?? 64000);
  const thinkingOn = s.options.thinking !== "off";
  // Server-side fallbacks only on the first-party API: a proxy may reject the field.
  const useFallbacks = !s.baseUrl && FALLBACK_MODELS.has(s.model) && s.options.fallbacks !== false;

  const toolDefs = (tools: ProviderToolDef[]): Anthropic.Beta.BetaToolUnion[] =>
    tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
      // Stream large inputs (file contents) as generated; inputs are validated before running.
      ...(s.baseUrl ? {} : { eager_input_streaming: true }),
    }));

  return {
    async runTurn({ system, history, tools, signal, emit }) {
      const params: Anthropic.Beta.MessageCreateParamsStreaming = {
        model: s.model,
        max_tokens: maxTokens,
        stream: true,
        system: [{ type: "text", text: system }],
        messages: webToolsAvailable(s.baseUrl)
          ? (history as Anthropic.Beta.BetaMessageParam[])
          : withoutServerBlocks(history as Anthropic.Beta.BetaMessageParam[]),
        // Sorted, stable tool list + frozen system prompt keep the cached prefix valid.
        // Anthropic's web fetch replaces read_webpage; read_webpage comes back if this API refuses the web tools.
        tools: webToolsAvailable(s.baseUrl) ? [...toolDefs(tools.filter((t) => t.name !== "read_webpage")), ...WEB_TOOLS] : toolDefs(tools),
        cache_control: { type: "ephemeral" },
        output_config: { effort },
        ...(thinkingOn ? { thinking: { type: "adaptive", display: "summarized" } as const } : {}),
        ...(useFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      };

      let message: Anthropic.Beta.BetaMessage | null = null;
      for (let attempt = 0; ; attempt++) {
        try {
          const { stream: _s, ...rest } = params;
          const stream = client.beta.messages.stream(rest, { signal });
          for await (const ev of stream) {
            if (ev.type === "content_block_start" && ev.content_block.type === "tool_use") {
              emit({ type: "tool_input_start", toolUseId: ev.content_block.id, name: ev.content_block.name });
            } else if (ev.type === "content_block_delta") {
              if (ev.delta.type === "text_delta") emit({ type: "text_delta", text: ev.delta.text });
              else if (ev.delta.type === "thinking_delta") emit({ type: "thinking_delta", text: ev.delta.thinking });
            }
          }
          message = await stream.finalMessage();
          break;
        } catch (err) {
          // A proxy that doesn't support the web server tools: remember that and carry on without them.
          if (
            err instanceof Anthropic.BadRequestError &&
            webToolsAvailable(s.baseUrl) &&
            /web_search|web_fetch|server.?tool|tool.{0,20}type|tools\.\d+/i.test(err.message)
          ) {
            noWebTools.add(s.baseUrl ?? "");
            params.tools = toolDefs(tools);
            params.messages = withoutServerBlocks(params.messages);
            emit({ type: "notice", text: "This API doesn't offer web search, so the assistant reads web pages itself instead." });
            continue;
          }
          // Typed API errors (auth, rate limit, 4xx/5xx after SDK retries) surface to the user.
          // Anything else is an unparseable eagerly-streamed tool input or a dropped connection: re-issue.
          if (err instanceof Anthropic.APIError || signal.aborted || attempt >= 2) throw err;
          emit({ type: "turn_start" });
        }
      }

      const toolCalls: ProviderToolCall[] = message.content
        .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
        .map((b) => ({ id: b.id, name: b.name, input: b.input }));

      const assistant = { role: "assistant", content: message.content };
      const stop = message.stop_reason;
      const result: TurnResult = { assistant, toolCalls, stop: "other" };
      if (stop === "refusal") {
        result.stop = "refusal";
        result.stopDetail = message.stop_details?.explanation ?? "The model declined this request.";
        result.toolCalls = []; // never run tools from a refused turn
      } else if (stop === "max_tokens") {
        result.stop = "max_tokens";
        if (toolCalls.length) {
          result.toolCalls = toolCalls.map((t) => ({ ...t, input: undefined, parseError: "Tool input was truncated by max_tokens" }));
        }
      } else if (stop === "pause_turn") result.stop = "pause";
      else if (toolCalls.length) result.stop = "tool_use";
      else result.stop = "end";
      return result;
    },

    userMessage(text) {
      return { role: "user", content: [{ type: "text", text }] };
    },

    toolResultMessages(results) {
      return [
        {
          role: "user",
          content: results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.content, is_error: r.isError })),
        },
      ];
    },

    display: anthropicDisplay,
  };
}

export function anthropicDisplay(native: unknown): DisplayParts {
  const m = native as { role: string; content: string | Array<Record<string, unknown>> };
  const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
  const isToolResult = m.role === "user" && blocks.every((b) => b.type === "tool_result");
  return {
    role: isToolResult ? "tool" : (m.role as "user" | "assistant"),
    text: withSources(blocks),
    thinking: blocks.filter((b) => b.type === "thinking").map((b) => (b.thinking as string) ?? "").join("\n\n"),
    toolUseIds: blocks.filter((b) => b.type === "tool_use").map((b) => b.id as string),
  };
}
