import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { hostGateway, runOnHost } from "@/lib/server/host-commands";
import { SERVER_APPS, actionScript, parseStatus, serverApp, statusScript } from "@/lib/server-apps";

/** The optional apps for this server and whether each is installed, on, or busy installing/switching. */
export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const { gw } = await hostGateway(user.id, id);
  const apps = await Promise.all(
    SERVER_APPS.map(async (app) => {
      const { out } = await runOnHost(gw, statusScript(app), 60, req.signal);
      return { ...parseStatus(app.id, out), name: app.name, description: app.description, memory: app.memory, login: app.login, webPort: app.webPort };
    }),
  );
  return NextResponse.json({ apps });
});

/** Install an app, or switch it on or off. Runs in the background on the server; GET shows the progress. */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const b = await body(req, z.object({ app: z.string().max(64), action: z.enum(["install", "start", "stop"]) }));
  const app = serverApp(b.app);
  if (!app) throw new ApiError(404, "No such app");
  const { gw } = await hostGateway(user.id, id);
  const { out } = await runOnHost(gw, actionScript(app, b.action), 60, req.signal);
  if (out.includes("NOTINSTALLED")) throw new ApiError(409, `${app.name} isn't installed yet.`);
  if (out.includes("ALREADY")) return NextResponse.json({ started: false, already: true });
  if (!out.includes("STARTED")) throw new ApiError(502, `Couldn't start: ${out.trim().slice(-500) || "no output"}`);
  await audit(user.id, `server.app.${b.action}`, id, { app: app.id });
  return NextResponse.json({ started: true });
});
