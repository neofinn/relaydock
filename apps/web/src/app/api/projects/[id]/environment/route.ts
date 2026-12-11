import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { loadProject, projectGateway, syncEnvState } from "@/lib/server/projects";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create") }),
  z.object({ action: z.literal("start") }),
  z.object({ action: z.literal("stop") }),
  // Destroying wipes the workspace volume, so it needs an explicit typed confirmation.
  z.object({ action: z.literal("destroy"), confirm: z.string() }),
]);

export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const project = await loadProject(user.id, id);
  const b = await body(req, Body);
  const gw = await projectGateway(user.id, project);
  let state: string;
  switch (b.action) {
    case "create": {
      const info = await gw.create({
        id: project.envId,
        image: project.image ?? undefined,
        cpus: project.cpus ?? undefined,
        memoryMb: project.memoryMb ?? undefined,
        labels: { "dev.relaydock.project": project.id },
      });
      state = info.state;
      break;
    }
    case "start":
      state = (await gw.start(project.envId)).state;
      break;
    case "stop":
      state = (await gw.stop(project.envId)).state;
      break;
    case "destroy":
      if (b.confirm !== project.name) throw new ApiError(400, "Type the project name to confirm");
      await gw.destroy(project.envId);
      state = "missing";
      break;
  }
  await syncEnvState(project.id, state);
  await audit(user.id, `environment.${b.action}`, project.id);
  return NextResponse.json({ state });
});
