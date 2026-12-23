import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { currentUser } from "@/lib/server/auth";
import { env } from "@/lib/server/env";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", env.appUrl));
  if (!env.githubClientId) return NextResponse.redirect(new URL("/settings/github?github=not_configured", env.appUrl));
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set("rd_gh_state", state, { httpOnly: true, secure: env.secureCookies, sameSite: "lax", path: "/", maxAge: 600 });
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", env.githubClientId);
  url.searchParams.set("redirect_uri", `${env.appUrl}/api/github/oauth/callback`);
  url.searchParams.set("scope", "repo read:user");
  url.searchParams.set("state", state);
  return NextResponse.redirect(url);
}
