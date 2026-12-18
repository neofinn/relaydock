import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { fileLinkToken } from "@/lib/server/file-links";
import { route, type Ctx } from "@/lib/server/http";
import { loadProject } from "@/lib/server/projects";

/** A signed base URL for this project's files (/f/<token>/), for showing artifacts. */
export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  await loadProject(user.id, id);
  const { token, expiresAt } = fileLinkToken(user.id, id);
  return NextResponse.json({ base: `/f/${token}/`, expiresAt }, { headers: { "cache-control": "no-store" } });
});
