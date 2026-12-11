import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { body, route } from "@/lib/server/http";
import { deleteSecret } from "@/lib/server/secrets";
import { saveGithubToken } from "@/lib/server/github";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const [conn] = await db.select().from(schema.githubConnections).where(eq(schema.githubConnections.userId, user.id));
  return NextResponse.json({
    connected: !!conn,
    login: conn?.login ?? null,
    method: conn?.method ?? null,
    scopes: conn?.scopes ?? null,
    oauthAvailable: !!(env.githubClientId && env.githubClientSecret),
  });
});

export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const { token } = await body(req, z.object({ token: z.string().min(10).max(500) }));
  const login = await saveGithubToken(user.id, token.trim(), "pat");
  return NextResponse.json({ ok: true, login });
});

export const DELETE = route(async (req: Request) => {
  const user = await requireUser(req);
  const [conn] = await db.select().from(schema.githubConnections).where(eq(schema.githubConnections.userId, user.id));
  if (conn) {
    await db.delete(schema.githubConnections).where(eq(schema.githubConnections.userId, user.id));
    await deleteSecret(user.id, conn.secretId);
    await audit(user.id, "github.disconnect", conn.login);
  }
  return NextResponse.json({ ok: true });
});
