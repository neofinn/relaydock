import { NextResponse } from "next/server";
import { destroySession } from "@/lib/server/auth";
import { assertSameOrigin, route } from "@/lib/server/http";

export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  await destroySession();
  return NextResponse.json({ ok: true });
});
