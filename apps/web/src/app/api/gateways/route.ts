import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { body, route } from "@/lib/server/http";
import { putSecret } from "@/lib/server/secrets";
import { assertSafeOutboundUrl } from "@/lib/server/url-guard";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const rows = await db
    .select({ id: schema.gateways.id, label: schema.gateways.label, url: schema.gateways.url, createdAt: schema.gateways.createdAt })
    .from(schema.gateways)
    .where(eq(schema.gateways.userId, user.id))
    .orderBy(asc(schema.gateways.createdAt));
  return NextResponse.json({ gateways: rows });
});

export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(
    req,
    z.object({ label: z.string().min(1).max(60), url: z.string().url().max(500), secret: z.string().min(32).max(512) }),
  );
  await assertSafeOutboundUrl(b.url);
  const secretId = await putSecret(user.id, "gateway_secret", b.secret);
  const [row] = await db.insert(schema.gateways).values({ userId: user.id, label: b.label, url: b.url, secretId }).returning({ id: schema.gateways.id });
  await audit(user.id, "gateway.create", row!.id, { url: b.url });
  return NextResponse.json({ id: row!.id }, { status: 201 });
});
