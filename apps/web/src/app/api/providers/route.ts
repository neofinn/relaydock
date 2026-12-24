import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route } from "@/lib/server/http";
import { putSecret, secretHint } from "@/lib/server/secrets";
import { assertSafeOutboundUrl } from "@/lib/server/url-guard";
import { ProviderBody } from "./shared";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const rows = await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.userId, user.id)).orderBy(asc(schema.providerConfigs.createdAt));
  const providers = await Promise.all(
    rows.map(async ({ secretId, userId: _u, ...p }) => ({ ...p, keyHint: await secretHint(user.id, secretId) })),
  );
  return NextResponse.json({ providers });
});

export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(req, ProviderBody);
  if (b.kind === "openai_compatible" && !b.baseUrl) throw new ApiError(400, "OpenAI-compatible providers need a base URL");
  if (b.kind === "anthropic" && !b.apiKey) throw new ApiError(400, "An Anthropic API key is required");
  if (b.baseUrl) await assertSafeOutboundUrl(b.baseUrl);
  const secretId = b.apiKey ? await putSecret(user.id, "provider_api_key", b.apiKey) : null;
  const existing = await db.select({ id: schema.providerConfigs.id }).from(schema.providerConfigs).where(eq(schema.providerConfigs.userId, user.id));
  const isDefault = b.isDefault || existing.length === 0;
  if (isDefault) await db.update(schema.providerConfigs).set({ isDefault: false }).where(eq(schema.providerConfigs.userId, user.id));
  const [row] = await db
    .insert(schema.providerConfigs)
    .values({
      userId: user.id,
      kind: b.kind,
      label: b.label,
      baseUrl: b.baseUrl ?? null,
      model: b.model,
      secretId,
      isDefault,
      options: b.options ?? {},
      ...(b.models?.length ? { models: b.models, modelsFetchedAt: new Date() } : {}),
    })
    .returning({ id: schema.providerConfigs.id });
  await audit(user.id, "provider.create", row!.id, { kind: b.kind, model: b.model });
  return NextResponse.json({ id: row!.id }, { status: 201 });
});
