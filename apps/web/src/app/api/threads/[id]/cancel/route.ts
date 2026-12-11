import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { route, type Ctx } from "@/lib/server/http";
import { loadThread } from "@/lib/server/threads";
import { cancelRun } from "@/lib/server/agent/runner";
import { publish } from "@/lib/server/agent/bus";

export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const thread = await loadThread(user.id, id);
  const aborted = cancelRun(id);
  // A run lost to a server restart has no live controller; reset it so the chat is usable.
  if (!aborted && thread.status === "running") {
    await db.update(schema.threads).set({ status: "idle", lastError: "Run interrupted" }).where(eq(schema.threads.id, id));
    publish(id, { type: "status", status: "idle", error: "Run interrupted" });
  }
  return NextResponse.json({ ok: true, aborted });
});
