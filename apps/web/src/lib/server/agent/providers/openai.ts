import "server-only";
import { openaiReasoningEffort } from "@/lib/effort";
import OpenAI from "openai";
import type { DisplayParts, Provider, ProviderSettings, ProviderToolCall } from "./types";

/**
 * Any OpenAI-compatible Chat Completions endpoint (OpenAI, OpenRouter, Together,
 * Groq, vLLM, Ollama, LM Studio, ...). Uses streaming + function tools.
 */
export function openaiCompatibleProvider(s: ProviderSettings): Provider {
  const client = new OpenAI({ apiKey: s.apiKey || "not-needed", baseURL: s.baseUrl || undefined, maxRetries: 2 });
  const maxTokens = s.options.maxTokens ? Number(s.options.maxTokens) : undefined;
  // Only when an effort was picked: some OpenAI-compatible APIs don't know the field.
  const reasoningEffort = openaiReasoningEffort(s.options.effort);

  return {
    async runTurn({ system, history, tools, signal, emit }) {
      const stream = await client.chat.completions.create(
        {
          model: s.model,
          stream: true,
          messages: [{ role: "system", content: system }, ...(history as OpenAI.Chat.ChatCompletionMessageParam[])],
          ...(tools.length
            ? {
                tools: tools.map((t) => ({
                  type: "function" as const,
                  function: { name: t.name, description: t.description, parameters: t.inputSchema },
                })),
              }
            : {}),
          ...(maxTokens ? { max_tokens: maxTokens } : {}),
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
        },
        { signal },
      );

      let text = "";
      let finish: string | null = null;
      const calls = new Map<number, { id: string; name: string; args: string }>();
      for await (const chunk of stream) {
        const choice = chunk.choices[0];
        if (!choice) continue;
        const delta = choice.delta as OpenAI.Chat.ChatCompletionChunk.Choice.Delta & {
          reasoning_content?: string;
          reasoning?: string;
        };
        if (delta.content) {
          text += delta.content;
          emit({ type: "text_delta", text: delta.content });
        }
        const reasoning = delta.reasoning_content ?? delta.reasoning;
        if (reasoning) emit({ type: "thinking_delta", text: reasoning });
        for (const tc of delta.tool_calls ?? []) {
          let c = calls.get(tc.index);
          if (!c) {
            calls.set(tc.index, (c = { id: tc.id ?? `call_${tc.index}_${Date.now()}`, name: "", args: "" }));
          }
          if (tc.id) c.id = tc.id;
          if (tc.function?.name) {
            c.name += tc.function.name;
            emit({ type: "tool_input_start", toolUseId: c.id, name: c.name });
          }
          if (tc.function?.arguments) c.args += tc.function.arguments;
        }
        if (choice.finish_reason) finish = choice.finish_reason;
      }

      const ordered = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
      const toolCalls: ProviderToolCall[] = ordered.map((c) => {
        if (finish === "length") return { id: c.id, name: c.name, input: undefined, parseError: "Tool input was truncated (length)" };
        try {
          return { id: c.id, name: c.name, input: c.args.trim() ? JSON.parse(c.args) : {} };
        } catch {
          return { id: c.id, name: c.name, input: undefined, parseError: `INVALID_JSON: ${c.args.slice(0, 2000)}` };
        }
      });

      const assistant: Record<string, unknown> = { role: "assistant", content: text || null };
      if (ordered.length) {
        assistant.tool_calls = ordered.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args || "{}" } }));
      }
      return {
        assistant,
        toolCalls,
        stop:
          finish === "content_filter" ? "refusal" : finish === "length" ? "max_tokens" : toolCalls.length ? "tool_use" : "end",
        stopDetail: finish === "content_filter" ? "The provider's content filter stopped this response." : undefined,
      };
    },

    userMessage(text) {
      return { role: "user", content: text };
    },

    toolResultMessages(results) {
      return results.map((r) => ({
        role: "tool",
        tool_call_id: r.id,
        content: r.isError ? `ERROR: ${r.content}` : r.content,
      }));
    },

    display: openaiDisplay,
  };
}

export function openaiDisplay(native: unknown): DisplayParts {
  const m = native as { role: string; content: unknown; tool_calls?: Array<{ id: string }> };
  const text =
    typeof m.content === "string"
      ? m.content
      : Array.isArray(m.content)
        ? (m.content as Array<{ type: string; text?: string }>).filter((p) => p.type === "text").map((p) => p.text).join("")
        : "";
  return {
    role: m.role === "tool" ? "tool" : (m.role as "user" | "assistant"),
    text,
    thinking: "",
    toolUseIds: (m.tool_calls ?? []).map((t) => t.id),
  };
}
