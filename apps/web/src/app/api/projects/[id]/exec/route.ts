import { z } from "zod";
import { audit, requireUser } from "@/lib/server/auth";
import { body, sseResponse, type Ctx } from "@/lib/server/http";
import { jsonError } from "@/lib/server/http";
import { loadProject, projectGateway } from "@/lib/server/projects";
import { recordUserCommand } from "@/lib/server/command-stream";

/** User-typed command from the environment console. The user is the actor, so no approval card. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser(req);
    const { id } = await ctx.params;
    const project = await loadProject(user.id, id);
    const b = await body(req, z.object({ command: z.string().min(1).max(20000), cwd: z.string().max(1024).optional(), timeoutSec: z.number().int().min(1).max(3600).optional() }));
    const gw = await projectGateway(user.id, project);
    await audit(user.id, "environment.exec", project.id, { command: b.command.slice(0, 500) });
    return sseResponse(req, async (send, signal) => {
      await recordUserCommand(project.id, b.command, gw.exec(project.envId, { command: b.command, cwd: b.cwd, timeoutSec: b.timeoutSec ?? 600 }, signal), send);
    });
  } catch (e) {
    return jsonError(e);
  }
}
