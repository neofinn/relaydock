import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { route, type Ctx } from "@/lib/server/http";
import { GatewayClient } from "@/lib/server/gateway-client";

/** Checks reachability and that the shared secret is accepted (signed list call). */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const gw = await GatewayClient.forGateway(user.id, id);
  try {
    const { environments } = await gw.list();
    return NextResponse.json({ ok: true, environments: environments.length });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message });
  }
});
