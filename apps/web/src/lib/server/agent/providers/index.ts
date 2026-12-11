import "server-only";
import { anthropicDisplay, anthropicProvider } from "./anthropic";
import { openaiCompatibleProvider, openaiDisplay } from "./openai";
import type { Provider, ProviderSettings } from "./types";

export type ProviderKind = "anthropic" | "openai_compatible";

export function makeProvider(kind: ProviderKind, s: ProviderSettings): Provider {
  return kind === "anthropic" ? anthropicProvider(s) : openaiCompatibleProvider(s);
}

export function displayFor(kind: ProviderKind) {
  return kind === "anthropic" ? anthropicDisplay : openaiDisplay;
}
