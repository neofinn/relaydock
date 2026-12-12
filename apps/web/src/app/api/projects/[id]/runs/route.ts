import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { route, type Ctx } from "@/lib/server/http";
import { loadProject } from "@/lib/server/projects";

export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  await loadProject(user.id, id);
  const runs = await db.select().from(schema.commandRuns).where(eq(schema.commandRuns.projectId, id)).orderBy(desc(schema.commandRuns.startedAt)).limit(50);
  return NextResponse.json({ runs });
});
