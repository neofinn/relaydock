import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route } from "@/lib/server/http";
import { envIdForProject, GatewayClient } from "@/lib/server/gateway-client";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const projects = await db.select().from(schema.projects).where(eq(schema.projects.userId, user.id)).orderBy(desc(schema.projects.updatedAt));
  return NextResponse.json({ projects });
});

export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(
    req,
    z.object({
      name: z.string().min(1).max(80),
      gatewayId: z.string().uuid(),
      image: z.string().max(200).optional(),
      cpus: z.number().min(0.25).max(32).optional(),
      memoryMb: z.number().int().min(256).max(65536).optional(),
      createEnvironment: z.boolean().default(true),
    }),
  );
  const [gw] = await db.select({ id: schema.gateways.id }).from(schema.gateways).where(and(eq(schema.gateways.id, b.gatewayId), eq(schema.gateways.userId, user.id)));
  if (!gw) throw new ApiError(400, "Unknown gateway");
  const id = randomUUID();
  const envId = envIdForProject(id);
  await db.insert(schema.projects).values({
    id,
    userId: user.id,
    name: b.name,
    gatewayId: gw.id,
    envId,
    image: b.image ?? null,
    cpus: b.cpus ?? null,
    memoryMb: b.memoryMb ?? null,
    envState: "missing",
  });
  await audit(user.id, "project.create", id);
  if (b.createEnvironment) {
    try {
      const gateway = await GatewayClient.forGateway(user.id, gw.id);
      const info = await gateway.create({ id: envId, image: b.image, cpus: b.cpus, memoryMb: b.memoryMb, labels: { "dev.relaydock.project": id } });
      await db.update(schema.projects).set({ envState: info.state }).where(eq(schema.projects.id, id));
    } catch (e) {
      await db.update(schema.projects).set({ envState: "error" }).where(eq(schema.projects.id, id));
      return NextResponse.json({ id, warning: `Project created, but the environment failed: ${(e as Error).message}` }, { status: 201 });
    }
  }
  return NextResponse.json({ id }, { status: 201 });
});
