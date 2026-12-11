import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { ApiError, route, type Ctx } from "@/lib/server/http";
import { getSecret } from "@/lib/server/secrets";
import { connectMcp, listAllTools } from "@/lib/server/mcp";

export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const [row] = await db.select().from(schema.mcpConnectors).where(and(eq(schema.mcpConnectors.id, id), eq(schema.mcpConnectors.userId, user.id)));
  if (!row) throw new ApiError(404, "Connector not found");
  try {
    const client = await connectMcp(row.url, row.secretId ? await getSecret(user.id, row.secretId) : null);
    const tools = await listAllTools(client);
    await client.close();
    return NextResponse.json({
      ok: true,
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description ?? "",
        readOnly: t.annotations?.readOnlyHint === true,
        destructive: t.annotations?.destructiveHint === true,
      })),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message });
  }
});
