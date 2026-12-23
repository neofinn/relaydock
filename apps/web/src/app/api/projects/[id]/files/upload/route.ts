import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { body, route, type Ctx } from "@/lib/server/http";
import { loadProject, projectGateway } from "@/lib/server/projects";

/**
 * One chunk of a file attached in a project chat. It lands in the project's workspace as /workspace/uploads/<name>,
 * where the assistant can open, convert or use it. The phone sends the file in order, 4 MB at a time.
 */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const b = await body(
    req,
    z.object({
      name: z
        .string()
        .min(1)
        .max(200)
        .regex(/^[^/\\\0]+$/, "file name without slashes")
        .refine((n) => n !== "." && n !== "..", "bad file name"),
      offset: z.number().int().min(0),
      data: z.string().max(8_400_000),
    }),
  );
  const project = await loadProject(user.id, id);
  const gateway = await projectGateway(user.id, project);
  const r = await gateway.appendFile(project.envId, `uploads/${b.name}`, b.offset, b.data);
  return NextResponse.json({ path: r.path, size: r.size });
});
