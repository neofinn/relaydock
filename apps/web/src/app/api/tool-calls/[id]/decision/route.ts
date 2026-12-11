import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, requireUser } from "@/lib/server/auth";
import { body, route, type Ctx } from "@/lib/server/http";
import { decideToolCall } from "@/lib/server/agent/runner";

export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const b = await body(req, z.object({ approve: z.boolean(), note: z.string().max(2000).optional() }));
  const r = await decideToolCall(user.id, id, b.approve, b.note);
  await audit(user.id, b.approve ? "tool.approve" : "tool.deny", id);
  return NextResponse.json(r);
});
