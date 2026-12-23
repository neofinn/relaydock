import type { RunEvent } from "@/lib/events";

export interface ProviderToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ProviderToolCall {
  id: string;
  name: string;
  /** Parsed input, or undefined when it could not be parsed. */
  input: unknown;
  parseError?: string;
}

export interface TurnResult {
  /** Provider-native assistant message to append to history. */
  assistant: Record<string, unknown>;
  toolCalls: ProviderToolCall[];
  stop: "end" | "tool_use" | "max_tokens" | "refusal" | "pause" | "other";
  stopDetail?: string;
}

export interface ToolResultPayload {
  id: string;
  name: string;
  content: string;
  isError: boolean;
}

export interface Provider {
  runTurn(args: {
    system: string;
    history: unknown[];
    tools: ProviderToolDef[];
    signal: AbortSignal;
    emit: (e: RunEvent) => void;
  }): Promise<TurnResult>;
  userMessage(text: string): Record<string, unknown>;
  toolResultMessages(results: ToolResultPayload[]): Record<string, unknown>[];
  /** Extract display parts from a native message for the timeline. */
  display(native: unknown): DisplayParts;
}

export interface DisplayParts {
  role: "user" | "assistant" | "tool";
  text: string;
  thinking: string;
  toolUseIds: string[];
  /** Photos the user attached, as data: URLs. */
  images?: string[];
}

export interface ProviderSettings {
  apiKey: string;
  baseUrl: string | null;
  model: string;
  options: Record<string, unknown>;
}
