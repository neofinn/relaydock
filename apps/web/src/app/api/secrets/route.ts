import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, requireUser } from "@/lib/server/auth";
import { body, route } from "@/lib/server/http";
import { listSecrets, saveSecret } from "@/lib/server/user-secrets";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  return NextResponse.json({ secrets: await listSecrets(user.id) });
});

/** Save a secret (from Settings, the chat's secret catcher or a form the assistant asked for). The value never comes back. */
export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(req, z.object({ name: z.string().trim().min(1).max(64), value: z.string().min(1).max(16_384), note: z.string().max(300).optional() }));
  const r = await saveSecret(user.id, b.name.toUpperCase(), b.value, b.note ?? "");
  await audit(user.id, "secret.save", r.name);
  return NextResponse.json(r, { status: r.replaced ? 200 : 201 });
});
