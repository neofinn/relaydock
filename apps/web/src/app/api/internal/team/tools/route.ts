import { NextResponse } from "next/server";
import { route } from "@/lib/server/http";
import { riskHint, teamBotUser, teamTools } from "@/lib/server/team-bridge";

/** The user's RelayDock connections, as tools the team bot can use with relaydock_use. */
export const GET = route(async (req: Request) => {
  const userId = await teamBotUser(req);
  const { tools, close } = await teamTools(userId);
  try {
    return NextResponse.json({
      tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema, risk: riskHint(t) })),
    });
  } finally {
    await close();
  }
});
