import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { ApiError, route, type Ctx } from "@/lib/server/http";
import { getSecret } from "@/lib/server/secrets";

/** Verify credentials by listing models (no tokens spent). */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const [p] = await db
    .select()
    .from(schema.providerConfigs)
    .where(and(eq(schema.providerConfigs.id, id), eq(schema.providerConfigs.userId, user.id)));
  if (!p) throw new ApiError(404, "Provider not found");
  const apiKey = p.secretId ? await getSecret(user.id, p.secretId) : "";
  try {
    let models: string[] = [];
    if (p.kind === "anthropic") {
      const client = new Anthropic({ apiKey, baseURL: p.baseUrl || undefined, maxRetries: 0, timeout: 15_000 });
      for await (const m of client.models.list({ limit: 100 })) models.push(m.id);
    } else {
      const client = new OpenAI({ apiKey: apiKey || "not-needed", baseURL: p.baseUrl || undefined, maxRetries: 0, timeout: 15_000 });
      for await (const m of client.models.list()) models.push(m.id);
    }
    models = models.slice(0, 200);
    return NextResponse.json({ ok: true, models, modelFound: models.length === 0 || models.includes(p.model) });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof OpenAI.AuthenticationError) {
      return NextResponse.json({ ok: false, error: "Authentication failed: check the API key" });
    }
    return NextResponse.json({ ok: false, error: (e as Error).message });
  }
});
