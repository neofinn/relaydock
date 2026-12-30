import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { ApiError, route, type Ctx } from "@/lib/server/http";
import { deleteMemory } from "@/lib/server/memory";

export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success || !(await deleteMemory(user.id, id))) throw new ApiError(404, "Not found");
  return NextResponse.json({ ok: true });
});
