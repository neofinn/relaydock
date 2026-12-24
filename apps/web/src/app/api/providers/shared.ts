import { z } from "zod";

export const ProviderOptions = z
  .object({
    effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
    maxTokens: z.number().int().min(256).max(128000).optional(),
    thinking: z.enum(["adaptive", "off"]).optional(),
    fallbacks: z.boolean().optional(),
  })
  .strict();

export const ProviderBody = z.object({
  kind: z.enum(["anthropic", "openai_compatible"]),
  label: z.string().min(1).max(80),
  baseUrl: z.string().url().max(500).nullish(),
  model: z.string().min(1).max(200),
  apiKey: z.string().max(4096).optional(),
  isDefault: z.boolean().optional(),
  options: ProviderOptions.optional(),
  /** Models the API offers (e.g. from key detection), so chats can switch between them. */
  models: z.array(z.string().min(1).max(200)).max(500).optional(),
});
