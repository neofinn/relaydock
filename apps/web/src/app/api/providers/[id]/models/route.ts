import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { ApiError, route, type Ctx } from "@/lib/server/http";
import { modelsOf } from "@/lib/server/provider-models";

/** The models a provider offers, for the chat's model picker. ?refresh=1 asks the API again. */
export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const [p] = await db
    .select()
    .from(schema.providerConfigs)
    .where(and(eq(schema.providerConfigs.id, id), eq(schema.providerConfigs.userId, user.id)));
  if (!p) throw new ApiError(404, "Provider not found");
  const r = await modelsOf(user.id, p, { refresh: new URL(req.url).searchParams.get("refresh") === "1" });
  return NextResponse.json({ id: p.id, model: p.model, ...r });
});
