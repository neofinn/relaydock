import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { ApiError, route } from "@/lib/server/http";

/**
 * The signed-in user's own team (the team bot service on the private network). /api/team/<path> goes to the
 * team's /api/<path>, with the shared secret and the user's id so each person only ever reaches their own team.
 */
async function forward(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const user = await requireUser(req);
  const tb = env.teamBot;
  if (!tb) throw new ApiError(503, "The team isn't installed on this server yet. Update the app (Settings → Servers) to add it.");
  const { path } = await ctx.params;
  const sub = (path ?? []).join("/");
  if (!/^[A-Za-z0-9_./-]{1,200}$/.test(sub) || sub.includes("..")) throw new ApiError(400, "Bad path");
  const search = new URL(req.url).search;
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let res: Response;
  try {
    res = await fetch(`${tb.url}/api/${sub}${search}`, {
      method: req.method,
      headers: {
        authorization: `Bearer ${tb.secret}`,
        "x-relaydock-user": user.id,
        // Only the owner's team gets the OpenClaw agent bundled with RelayDock.
        ...(user.isOwner ? { "x-relaydock-owner": "1" } : {}),
        ...(hasBody ? { "content-type": req.headers.get("content-type") ?? "application/json" } : {}),
      },
      body: hasBody ? await req.arrayBuffer() : undefined,
      signal: AbortSignal.timeout(15 * 60_000),
      cache: "no-store",
    });
  } catch (e) {
    throw new ApiError(502, `The team isn't answering right now (${(e as Error).message}). Try again in a minute.`);
  }
  if (!res.ok) {
    // The team answers {detail}; the app reads {error}. A 401 here means the shared secret doesn't match.
    if (res.status === 401) throw new ApiError(502, "The team service rejected RelayDock (RD_TEAMBOT_SECRET differs). Re-run the update.");
    const data = (await res.json().catch(() => ({}))) as { detail?: unknown; error?: string };
    const detail = typeof data.detail === "string" ? data.detail : data.error ?? `Team error ${res.status}`;
    return NextResponse.json({ error: detail }, { status: res.status });
  }
  const headers = new Headers();
  for (const h of ["content-type", "content-length", "content-disposition"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new NextResponse(res.body, { status: res.status, headers });
}

export const GET = route(forward);
export const POST = route(forward);
export const PUT = route(forward);
export const DELETE = route(forward);
export const dynamic = "force-dynamic";
