import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { route, type Ctx } from "@/lib/server/http";
import { loadProject, projectGateway } from "@/lib/server/projects";

export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const project = await loadProject(user.id, id);
  const url = new URL(req.url);
  const gw = await projectGateway(user.id, project);
  const file = url.searchParams.get("file");
  if (file) return NextResponse.json(await gw.readFile(project.envId, file, 500_000));
  return NextResponse.json(await gw.listFiles(project.envId, url.searchParams.get("path") ?? ".", 1));
});
