import { eq } from "drizzle-orm";
import { posix } from "node:path";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { body, jsonError, sseResponse, type Ctx } from "@/lib/server/http";
import { loadProject, projectGateway } from "@/lib/server/projects";
import { recordUserCommand } from "@/lib/server/command-stream";
import { githubToken, isGithubUrl } from "@/lib/server/github";

export async function POST(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser(req);
    const { id } = await ctx.params;
    const project = await loadProject(user.id, id);
    const b = await body(
      req,
      z.object({ url: z.string().url().startsWith("https://"), dir: z.string().max(255).optional(), branch: z.string().max(255).optional() }),
    );
    const gw = await projectGateway(user.id, project);
    const token = isGithubUrl(b.url) ? await githubToken(user.id) : null;
    const dir = b.dir || posix.basename(new URL(b.url).pathname).replace(/\.git$/, "") || "repo";
    await audit(user.id, "environment.clone", project.id, { url: b.url });
    return sseResponse(req, async (send, signal) => {
      const { exitCode } = await recordUserCommand(
        project.id,
        `git clone ${b.url} ${dir}`,
        gw.clone(project.envId, { url: b.url, dir, branch: b.branch, token: token ?? undefined }, signal),
        send,
      );
      if (exitCode === 0) {
        await db.update(schema.projects).set({ repoUrl: b.url, repoDir: dir, updatedAt: new Date() }).where(eq(schema.projects.id, project.id));
      }
    });
  } catch (e) {
    return jsonError(e);
  }
}
