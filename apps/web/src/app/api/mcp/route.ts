import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { body, route } from "@/lib/server/http";
import { putSecret, secretHint } from "@/lib/server/secrets";
import { assertSafeOutboundUrl } from "@/lib/server/url-guard";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const rows = await db.select().from(schema.mcpConnectors).where(eq(schema.mcpConnectors.userId, user.id)).orderBy(asc(schema.mcpConnectors.name));
  return NextResponse.json({
    connectors: await Promise.all(rows.map(async ({ secretId, userId: _u, ...c }) => ({ ...c, tokenHint: await secretHint(user.id, secretId) }))),
  });
});

export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(
    req,
    z.object({
      name: z.string().min(1).max(40).regex(/^[\w .-]+$/, "Letters, numbers, spaces, . _ - only"),
      url: z.string().url().max(500),
      token: z.string().max(4096).optional(),
      autoApproveReads: z.boolean().optional(),
    }),
  );
  await assertSafeOutboundUrl(b.url);
  const secretId = b.token ? await putSecret(user.id, "mcp_token", b.token) : null;
  const [row] = await db
    .insert(schema.mcpConnectors)
    .values({ userId: user.id, name: b.name, url: b.url, secretId, autoApproveReads: b.autoApproveReads ?? true })
    .returning({ id: schema.mcpConnectors.id });
  await audit(user.id, "mcp.create", row!.id, { url: b.url });
  return NextResponse.json({ id: row!.id }, { status: 201 });
});
