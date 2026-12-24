import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { deleteSecret, putSecret } from "@/lib/server/secrets";
import { assertSafeOutboundUrl } from "@/lib/server/url-guard";
import { ProviderBody } from "../shared";

async function load(userId: string, id: string) {
  const [row] = await db
    .select()
    .from(schema.providerConfigs)
    .where(and(eq(schema.providerConfigs.id, id), eq(schema.providerConfigs.userId, userId)));
  if (!row) throw new ApiError(404, "Provider not found");
  return row;
}

export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const row = await load(user.id, id);
  const b = await body(req, ProviderBody.omit({ kind: true }).partial());
  if (b.baseUrl) await assertSafeOutboundUrl(b.baseUrl);
  let secretId = row.secretId;
  if (b.apiKey) {
    secretId = await putSecret(user.id, "provider_api_key", b.apiKey);
  }
  if (b.isDefault) await db.update(schema.providerConfigs).set({ isDefault: false }).where(eq(schema.providerConfigs.userId, user.id));
  await db
    .update(schema.providerConfigs)
    .set({
      ...(b.label !== undefined && { label: b.label }),
      ...(b.baseUrl !== undefined && { baseUrl: b.baseUrl }),
      ...(b.model !== undefined && { model: b.model }),
      ...(b.isDefault && { isDefault: true }),
      ...(b.options !== undefined && { options: b.options }),
      ...(b.models !== undefined && { models: b.models, modelsFetchedAt: new Date() }),
      secretId,
    })
    .where(eq(schema.providerConfigs.id, id));
  if (b.apiKey && row.secretId) await deleteSecret(user.id, row.secretId);
  await audit(user.id, "provider.update", id, { keyRotated: !!b.apiKey });
  return NextResponse.json({ ok: true });
});

export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const row = await load(user.id, id);
  await db.delete(schema.providerConfigs).where(eq(schema.providerConfigs.id, id));
  await deleteSecret(user.id, row.secretId);
  await audit(user.id, "provider.delete", id);
  return NextResponse.json({ ok: true });
});
