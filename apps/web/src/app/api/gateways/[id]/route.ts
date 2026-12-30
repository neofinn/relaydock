import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { z } from "zod";
import { deleteSecret } from "@/lib/server/secrets";
import { NOTES_LIMIT } from "@/lib/technician";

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

/** The technician's notebook for this server. */
export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const [gw] = await db
    .select({ notes: schema.gateways.technicianNotes })
    .from(schema.gateways)
    .where(and(eq(schema.gateways.id, id), eq(schema.gateways.userId, user.id), eq(schema.gateways.shared, false)));
  if (!gw) throw new ApiError(404, "Gateway not found");
  return NextResponse.json({ notes: gw.notes });
});

export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const b = await body(req, z.object({ technicianMode: z.enum(["off", "ask", "auto"]).optional(), technicianNotes: z.string().max(NOTES_LIMIT).optional() }));
  if (b.technicianNotes !== undefined) {
    const [gw] = await db
      .update(schema.gateways)
      .set({ technicianNotes: b.technicianNotes.trim() })
      .where(and(eq(schema.gateways.id, id), eq(schema.gateways.userId, user.id), eq(schema.gateways.shared, false)))
      .returning({ id: schema.gateways.id });
    if (!gw) throw new ApiError(404, "Gateway not found");
  }
  if (!b.technicianMode) return NextResponse.json({ ok: true });
  const [gw] = await db
    .update(schema.gateways)
    .set({ technicianMode: b.technicianMode })
    .where(and(eq(schema.gateways.id, id), eq(schema.gateways.userId, user.id), eq(schema.gateways.shared, false)))
    .returning({ id: schema.gateways.id });
  if (!gw) throw new ApiError(404, "Gateway not found");
  await audit(user.id, "gateway.technician_mode", id, { mode: b.technicianMode });
  return NextResponse.json({ ok: true });
});
