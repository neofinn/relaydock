import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { refreshModels } from "@/lib/server/provider-models";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { ApiError, route, type Ctx } from "@/lib/server/http";

/** Verify credentials by listing models (no tokens spent); the list is remembered for the chat model picker. */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const [p] = await db
    .select()
    .from(schema.providerConfigs)
    .where(and(eq(schema.providerConfigs.id, id), eq(schema.providerConfigs.userId, user.id)));
  if (!p) throw new ApiError(404, "Provider not found");
  try {
    let models = await refreshModels(user.id, p);
    models = models.slice(0, 200);
    return NextResponse.json({ ok: true, models, modelFound: models.length === 0 || models.includes(p.model) });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof OpenAI.AuthenticationError) {
      return NextResponse.json({ ok: false, error: "Authentication failed: check the API key" });
    }
    return NextResponse.json({ ok: false, error: (e as Error).message });
  }
});
