import { NextResponse } from "next/server";
import { audit, requireUser } from "@/lib/server/auth";
import { route, type Ctx } from "@/lib/server/http";
import { removeSecret } from "@/lib/server/user-secrets";

export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  await removeSecret(user.id, id);
  await audit(user.id, "secret.delete", id);
  return NextResponse.json({ ok: true });
});
