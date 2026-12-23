import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { currentUser } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { saveGithubToken } from "@/lib/server/github";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const jar = await cookies();
  const expected = jar.get("rd_gh_state")?.value;
  jar.delete("rd_gh_state");
  const back = (q: string) => NextResponse.redirect(new URL(`/settings/github?github=${q}`, env.appUrl));
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", env.appUrl));
  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected) return back("state_mismatch");

  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: env.githubClientId,
      client_secret: env.githubClientSecret,
      code,
      redirect_uri: `${env.appUrl}/api/github/oauth/callback`,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string };
  if (!data.access_token) return back("exchange_failed");
  try {
    await saveGithubToken(user.id, data.access_token, "oauth");
  } catch {
    return back("token_rejected");
  }
  return back("connected");
}
