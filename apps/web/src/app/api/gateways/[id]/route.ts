import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, route, type Ctx } from "@/lib/server/http";
import { deleteSecret } from "@/lib/server/secrets";

export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const [gw] = await db.select().from(schema.gateways).where(and(eq(schema.gateways.id, id), eq(schema.gateways.userId, user.id)));
  if (!gw) throw new ApiError(404, "Gateway not found");
  await db.delete(schema.gateways).where(eq(schema.gateways.id, id));
  await deleteSecret(user.id, gw.secretId);
  await audit(user.id, "gateway.delete", id);
  return NextResponse.json({ ok: true });
});
