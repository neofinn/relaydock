import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { deleteSecret, putSecret } from "@/lib/server/secrets";

async function load(userId: string, id: string) {
  const [row] = await db.select().from(schema.mcpConnectors).where(and(eq(schema.mcpConnectors.id, id), eq(schema.mcpConnectors.userId, userId)));
  if (!row) throw new ApiError(404, "Connector not found");
  return row;
}

export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const row = await load(user.id, id);
  const b = await body(req, z.object({ enabled: z.boolean().optional(), autoApproveReads: z.boolean().optional(), token: z.string().max(4096).optional() }));
  const secretId = b.token ? await putSecret(user.id, "mcp_token", b.token) : row.secretId;
  await db
    .update(schema.mcpConnectors)
    .set({
      ...(b.enabled !== undefined && { enabled: b.enabled }),
      ...(b.autoApproveReads !== undefined && { autoApproveReads: b.autoApproveReads }),
      secretId,
    })
    .where(eq(schema.mcpConnectors.id, id));
  if (b.token && row.secretId) await deleteSecret(user.id, row.secretId);
  return NextResponse.json({ ok: true });
});

export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const row = await load(user.id, id);
  await db.delete(schema.mcpConnectors).where(eq(schema.mcpConnectors.id, id));
  await deleteSecret(user.id, row.secretId);
  await audit(user.id, "mcp.delete", id);
  return NextResponse.json({ ok: true });
});
