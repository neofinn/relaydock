import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, createSession } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { ApiError, assertSameOrigin, body, route } from "@/lib/server/http";
import { hashPassword } from "@/lib/server/password";

const Body = z.object({ email: z.string().email().max(320), password: z.string().min(10).max(200) });

/** Create the first (owner) account, or register when RELAYDOCK_ALLOW_SIGNUP=true. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const { email, password } = await body(req, Body);
  const [{ count }] = (await db.select({ count: sql<number>`count(*)::int` }).from(schema.users)) as [{ count: number }];
  if (count > 0 && !env.allowSignup) throw new ApiError(403, "Sign-up is disabled");
  const [user] = await db
    .insert(schema.users)
    .values({ email: email.toLowerCase(), passwordHash: await hashPassword(password), isOwner: count === 0 })
    .onConflictDoNothing()
    .returning();
  if (!user) throw new ApiError(409, "An account with this email exists");
  await createSession(user.id, req.headers.get("user-agent"));
  await audit(user.id, "auth.signup");
  return NextResponse.json({ ok: true });
});
