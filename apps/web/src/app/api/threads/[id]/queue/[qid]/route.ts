import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { ApiError, route, type Ctx } from "@/lib/server/http";
import { loadThread } from "@/lib/server/threads";
import { unqueue } from "@/lib/server/agent/runner";

/** Take one waiting message off the queue (before it runs); returns its text to edit. */
export const DELETE = route(async (req: Request, ctx: Ctx<"id" | "qid">) => {
  const user = await requireUser(req);
  const { id, qid } = await ctx.params;
  await loadThread(user.id, id);
  if (!/^[0-9a-f-]{36}$/i.test(qid)) throw new ApiError(400, "Bad id");
  const [text] = await unqueue(id, qid);
  if (text === undefined) throw new ApiError(404, "That message already went");
  return NextResponse.json({ ok: true, text });
});
