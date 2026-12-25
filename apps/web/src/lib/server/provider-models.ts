import "server-only";
import { eq } from "drizzle-orm";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { db, schema } from "./db";
import { getSecret } from "./secrets";
import { isChatModel } from "../models";

type ProviderRow = typeof schema.providerConfigs.$inferSelect;

/** Ask the API for its models (no tokens spent). Throws when the API refuses. */
export async function fetchModels(userId: string, p: ProviderRow): Promise<string[]> {
  const apiKey = p.secretId ? await getSecret(userId, p.secretId) : "";
  const models: string[] = [];
  if (p.kind === "anthropic") {
    const client = new Anthropic({ apiKey, baseURL: p.baseUrl || undefined, maxRetries: 0, timeout: 15_000 });
    for await (const m of client.models.list({ limit: 100 })) {
      models.push(m.id);
      if (models.length >= 300) break;
    }
  } else {
    const client = new OpenAI({ apiKey: apiKey || "not-needed", baseURL: p.baseUrl || undefined, maxRetries: 0, timeout: 15_000 });
    for await (const m of client.models.list()) {
      models.push(m.id);
      if (models.length >= 300) break;
    }
  }
  return [...new Set(models)].filter(isChatModel);
}

/** Fetch the model list and remember it on the provider. */
export async function refreshModels(userId: string, p: ProviderRow): Promise<string[]> {
  const models = await fetchModels(userId, p);
  await db.update(schema.providerConfigs).set({ models, modelsFetchedAt: new Date() }).where(eq(schema.providerConfigs.id, p.id));
  return models;
}

/** The provider's models: the remembered list (refreshed when older than a day or empty), always including its default model. */
export async function modelsOf(userId: string, p: ProviderRow, opts: { refresh?: boolean } = {}): Promise<{ models: string[]; error: string | null }> {
  let models = p.models ?? [];
  let error: string | null = null;
  const stale = !p.modelsFetchedAt || Date.now() - p.modelsFetchedAt.getTime() > 24 * 3600_000;
  if (opts.refresh || !models.length || stale) {
    try {
      models = await refreshModels(userId, p);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  return { models: withDefault(models.filter(isChatModel), p.model), error };
}

/** The list with the default model first if it is missing (an API may not list every model it serves). */
export function withDefault(models: string[], model: string) {
  return models.includes(model) ? models : [model, ...models];
}
