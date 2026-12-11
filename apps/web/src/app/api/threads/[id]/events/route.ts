import type { RunEvent } from "@/lib/events";
import { requireUser } from "@/lib/server/auth";
import { jsonError, sseResponse, type Ctx } from "@/lib/server/http";
import { loadThread } from "@/lib/server/threads";
import { subscribe } from "@/lib/server/agent/bus";

export const dynamic = "force-dynamic";

/** Live run events for a thread (replays the current turn on connect). */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser(req);
    const { id } = await ctx.params;
    const thread = await loadThread(user.id, id);
    return sseResponse(req, async (send, signal) => {
      send("status", { type: "status", status: thread.status, error: thread.lastError } satisfies RunEvent);
      const unsubscribe = subscribe(id, (e) => send(e.type, e));
      const ping = setInterval(() => send("ping", {}), 15_000);
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      clearInterval(ping);
      unsubscribe();
    });
  } catch (e) {
    return jsonError(e);
  }
}
