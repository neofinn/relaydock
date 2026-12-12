import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, createSession } from "@/lib/server/auth";
import { ApiError, assertSameOrigin, body, route } from "@/lib/server/http";
import { verifyPassword } from "@/lib/server/password";

const Body = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });
const DUMMY = "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "==";

// Simple in-memory throttle per email+IP.
const attempts = new Map<string, { n: number; until: number }>();

export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const { email, password } = await body(req, Body);
  const key = `${email.toLowerCase()}|${req.headers.get("x-forwarded-for") ?? ""}`;
  const a = attempts.get(key);
  if (a && a.n >= 5 && a.until > Date.now()) throw new ApiError(429, "Too many attempts. Try again in a few minutes.");

  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email.toLowerCase()));
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY);
  if (!user || !ok) {
    attempts.set(key, { n: (a?.n ?? 0) + 1, until: Date.now() + 10 * 60_000 });
    await audit(user?.id ?? null, "auth.login_failed", email.toLowerCase());
    throw new ApiError(401, "Invalid email or password");
  }
  attempts.delete(key);
  await createSession(user.id, req.headers.get("user-agent"));
  await audit(user.id, "auth.login");
  return NextResponse.json({ ok: true });
});
