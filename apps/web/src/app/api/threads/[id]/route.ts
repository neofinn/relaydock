import { NextResponse } from "next/server";
import { EFFORTS } from "@/lib/effort";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { loadThread } from "@/lib/server/threads";
import { buildTimeline } from "@/lib/server/agent/timeline";
import { queueView, switchThreadProvider } from "@/lib/server/agent/runner";

export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const thread = await loadThread(user.id, id);
  const [pc] = thread.providerConfigId
    ? await db
        .select({ id: schema.providerConfigs.id, label: schema.providerConfigs.label, model: schema.providerConfigs.model })
        .from(schema.providerConfigs)
        .where(eq(schema.providerConfigs.id, thread.providerConfigId))
    : [];
  const [project] = thread.projectId
    ? await db.select({ id: schema.projects.id, name: schema.projects.name, envState: schema.projects.envState }).from(schema.projects).where(eq(schema.projects.id, thread.projectId))
    : [];
  return NextResponse.json({
    thread: { id: thread.id, title: thread.title, status: thread.status, lastError: thread.lastError, providerKind: thread.providerKind, effort: thread.effort },
    // The model this chat uses: one it picked, else its provider's default.
    provider: pc ? { ...pc, model: thread.model || pc.model } : null,
    project: project ?? null,
    gatewayId: thread.kind === "technician" ? thread.gatewayId : null,
    timeline: await buildTimeline(thread.id),
    queue: await queueView(thread.id),
  });
});

export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  await loadThread(user.id, id);
  const b = await body(
    req,
    z.object({
      title: z.string().min(1).max(120).optional(),
      providerConfigId: z.string().uuid().optional(),
      model: z.string().min(1).max(200).nullish(),
      effort: z.enum(EFFORTS).nullish(),
    }),
  );
  if (b.title) await db.update(schema.threads).set({ title: b.title }).where(eq(schema.threads.id, id));
  // null: back to the model connection's own setting.
  if (b.effort !== undefined) await db.update(schema.threads).set({ effort: b.effort }).where(eq(schema.threads.id, id));
  // Another model for this chat: it carries on with the whole conversation.
  if (b.providerConfigId) await switchThreadProvider(user.id, id, b.providerConfigId, b.model);
  return NextResponse.json({ ok: true });
});

export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const t = await loadThread(user.id, id);
  if (t.status === "running") throw new ApiError(409, "Stop the run before deleting this chat");
  await db.delete(schema.threads).where(eq(schema.threads.id, id));
  return NextResponse.json({ ok: true });
});
