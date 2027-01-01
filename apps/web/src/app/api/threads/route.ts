import { NextResponse } from "next/server";
import { EFFORTS } from "@/lib/effort";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { ApiError, body, route } from "@/lib/server/http";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const params = new URL(req.url).searchParams;
  const projectId = params.get("projectId");
  // scope=chats: plain chats only (no project), as listed in the side menu.
  const chatsOnly = params.get("scope") === "chats";
  const threads = await db
    .select({
      id: schema.threads.id,
      title: schema.threads.title,
      status: schema.threads.status,
      projectId: schema.threads.projectId,
      projectName: schema.projects.name,
      kind: schema.threads.kind,
      updatedAt: schema.threads.updatedAt,
    })
    .from(schema.threads)
    .leftJoin(schema.projects, eq(schema.projects.id, schema.threads.projectId))
    .where(and(eq(schema.threads.userId, user.id), projectId ? eq(schema.threads.projectId, projectId) : undefined, chatsOnly ? isNull(schema.threads.projectId) : undefined))
    .orderBy(desc(schema.threads.updatedAt))
    .limit(100);
  return NextResponse.json({ threads });
});

export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(req, z.object({ projectId: z.string().uuid().nullish(), providerConfigId: z.string().uuid().nullish(), model: z.string().min(1).max(200).nullish(), effort: z.enum(EFFORTS).nullish() }));
  const providers = await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.userId, user.id));
  const provider = b.providerConfigId ? providers.find((p) => p.id === b.providerConfigId) : (providers.find((p) => p.isDefault) ?? providers[0]);
  if (!provider) throw new ApiError(400, "Add a model provider in Settings first");
  if (b.projectId) {
    const [p] = await db.select({ id: schema.projects.id }).from(schema.projects).where(and(eq(schema.projects.id, b.projectId), eq(schema.projects.userId, user.id)));
    if (!p) throw new ApiError(400, "Unknown project");
  }
  const [thread] = await db
    .insert(schema.threads)
    .values({
      userId: user.id,
      projectId: b.projectId ?? null,
      providerConfigId: provider.id,
      providerKind: provider.kind,
      model: b.model && b.model !== provider.model ? b.model : null,
      effort: b.effort ?? null,
    })
    .returning({ id: schema.threads.id });
  return NextResponse.json({ id: thread!.id }, { status: 201 });
});
