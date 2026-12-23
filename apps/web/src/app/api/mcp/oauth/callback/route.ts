import { NextResponse } from "next/server";
import { currentUser } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { audit } from "@/lib/server/auth";
import { finishOAuth } from "@/lib/server/mcp-oauth";

/** The MCP server's sign-in page sends the user back here with ?code&state. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (q: string) => NextResponse.redirect(new URL(`/settings/connectors?mcp=${encodeURIComponent(q)}`, env.appUrl));
  // The signed-in RelayDock user must be the one who started the sign-in, so nobody can attach their account to yours.
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", env.appUrl));
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (error) return back(`denied:${url.searchParams.get("error_description") ?? error}`.slice(0, 200));
  if (!code || !state) return back("error:Missing code");
  try {
    const row = await finishOAuth(state, code, user.id);
    await audit(user.id, "mcp.oauth", row.id, { url: row.url });
    return back(`connected:${row.name}`);
  } catch (e) {
    return back(`error:${(e as Error).message}`.slice(0, 200));
  }
}
