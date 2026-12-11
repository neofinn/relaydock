import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { ApiError, route } from "@/lib/server/http";
import { gh, githubToken, type RepoSummary } from "@/lib/server/github";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const token = await githubToken(user.id);
  if (!token) throw new ApiError(400, "GitHub is not connected");
  const q = new URL(req.url).searchParams.get("q")?.toLowerCase() ?? "";
  const repos = await gh<RepoSummary[]>(token, "/user/repos?per_page=100&sort=pushed");
  return NextResponse.json({
    repos: repos
      .filter((r) => !q || r.full_name.toLowerCase().includes(q))
      .map((r) => ({ fullName: r.full_name, private: r.private, defaultBranch: r.default_branch, cloneUrl: r.clone_url, description: r.description })),
  });
});
