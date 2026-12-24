import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, body, route } from "@/lib/server/http";
import { teamBotUser, teamComplete, type NeutralMessage } from "@/lib/server/team-bridge";

/** The team bot's model calls, run with the user's own RelayDock model (the keys never leave RelayDock). */
const Body = z.object({
  model: z.string().max(300).nullish(),
  system: z.string().max(400_000),
  messages: z.array(z.record(z.string(), z.unknown())).max(2000),
  tools: z
    .array(z.object({ name: z.string().min(1).max(128), description: z.string().max(8000), parameters: z.record(z.string(), z.unknown()) }))
    .max(256),
});

export const POST = route(async (req: Request) => {
  const userId = await teamBotUser(req);
  const b = await body(req, Body);
  try {
    return NextResponse.json(await teamComplete(userId, { ...b, messages: b.messages as unknown as NeutralMessage[] }));
  } catch (e) {
    if (e instanceof ApiError) throw e;
    return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 1000) }, { status: 502 });
  }
});
