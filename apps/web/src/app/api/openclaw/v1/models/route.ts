import { NextResponse } from "next/server";
import { route } from "@/lib/server/http";
import { openclawOwner } from "@/lib/server/openclaw-bridge";

/** OpenAI-style model list for the bundled OpenClaw: "default" is the owner's default RelayDock model. */
export const GET = route(async (req: Request) => {
  await openclawOwner(req);
  return NextResponse.json({ object: "list", data: [{ id: "default", object: "model", created: 0, owned_by: "relaydock" }] });
});
