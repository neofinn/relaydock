import { NextResponse } from "next/server";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { db, schema } from "@/lib/server/db";
import { ApiError, route } from "@/lib/server/http";

/**
 * Files the AI showed in chats (show_file), newest first and one entry per file: the Artifacts gallery.
 * ?projectId=… for one project.
 */
export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const projectId = new URL(req.url).searchParams.get("projectId");
  if (projectId && !z.string().uuid().safeParse(projectId).success) throw new ApiError(400, "Invalid projectId");
  const rows = await db
    .select({
      input: schema.toolCalls.input,
      createdAt: schema.toolCalls.createdAt,
      threadId: schema.threads.id,
      threadTitle: schema.threads.title,
      projectId: schema.projects.id,
      projectName: schema.projects.name,
    })
    .from(schema.toolCalls)
    .innerJoin(schema.threads, eq(schema.toolCalls.threadId, schema.threads.id))
    .innerJoin(schema.projects, eq(schema.threads.projectId, schema.projects.id))
    .where(
      and(
        eq(schema.threads.userId, user.id),
        eq(schema.projects.userId, user.id),
        isNotNull(schema.threads.projectId),
        eq(schema.toolCalls.name, "show_file"),
        eq(schema.toolCalls.status, "succeeded"),
        projectId ? eq(schema.projects.id, projectId) : undefined,
      ),
    )
    .orderBy(desc(schema.toolCalls.createdAt))
    .limit(500);
  const seen = new Set<string>();
  const artifacts = [];
  for (const r of rows) {
    const i = (r.input ?? {}) as { path?: unknown; caption?: unknown };
    if (typeof i.path !== "string" || !i.path) continue;
    const key = `${r.projectId}:${i.path.replace(/^\/workspace\//, "").replace(/^\.\//, "")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    artifacts.push({
      path: i.path,
      caption: typeof i.caption === "string" ? i.caption : "",
      createdAt: r.createdAt,
      threadId: r.threadId,
      threadTitle: r.threadTitle,
      projectId: r.projectId,
      projectName: r.projectName,
    });
  }
  return NextResponse.json({ artifacts: artifacts.slice(0, 200) });
});
