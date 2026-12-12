import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { body, route, type Ctx } from "@/lib/server/http";
import { startRun } from "@/lib/server/agent/runner";

/** Starts a background run. Progress arrives on GET /api/threads/:id/events. */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const { text } = await body(req, z.object({ text: z.string().trim().min(1).max(100_000) }));
  await startRun(user.id, id, text);
  return NextResponse.json({ ok: true }, { status: 202 });
});
