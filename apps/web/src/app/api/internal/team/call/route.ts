import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/server/auth";
import { body, route } from "@/lib/server/http";
import { teamBotUser, teamTools } from "@/lib/server/team-bridge";

/**
 * Run one of the user's RelayDock connection tools for the team bot. Reads run at once; anything else answers
 * needs_approval, and the team bot queues it for the user, then calls again with approved once they approve it.
 */
export const POST = route(async (req: Request) => {
  const userId = await teamBotUser(req);
  const b = await body(req, z.object({ tool: z.string().min(1).max(128), input: z.unknown(), approved: z.boolean().default(false) }));
  const { tools, close } = await teamTools(userId);
  try {
    const spec = tools.find((t) => t.name === b.tool);
    if (!spec) return NextResponse.json({ content: `Unknown tool ${b.tool}. Use relaydock_connections to see what's connected.`, is_error: true });
    const v = spec.validate(b.input ?? {});
    if (!v.ok) return NextResponse.json({ content: `Invalid input: ${v.error}`, is_error: true });
    const c = spec.classify(v.value);
    if (c.risk !== "read" && !b.approved) {
      return NextResponse.json({ needs_approval: true, summary: c.reason ?? `${b.tool} (${c.risk})` });
    }
    const out = await spec.run(v.value, { userId, toolCallId: `team-${Date.now()}`, signal: AbortSignal.timeout(5 * 60_000), emit: () => {} });
    if (c.risk !== "read") await audit(userId, "team.tool", b.tool, { risk: c.risk });
    return NextResponse.json({ content: out.content, is_error: out.isError ?? false });
  } finally {
    await close();
  }
});
