import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { and, eq, gt } from "drizzle-orm";
import { db, schema } from "./db";
import { env } from "./env";
import { ApiError, assertSameOrigin } from "./http";

export const SESSION_COOKIE = "rd_session";
const SESSION_DAYS = 30;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export async function createSession(userId: string, userAgent: string | null) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db.insert(schema.sessions).values({ tokenHash: hashToken(token), userId, userAgent, expiresAt });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env.secureCookies,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hashToken(token)));
  jar.delete(SESSION_COOKIE);
}

export interface SessionUser {
  id: string;
  email: string;
  isOwner: boolean;
}

export async function currentUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const [row] = await db
    .select({ id: schema.users.id, email: schema.users.email, isOwner: schema.users.isOwner })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.tokenHash, hashToken(token)), gt(schema.sessions.expiresAt, new Date())));
  return row ?? null;
}

/** For API routes: authenticates the session and blocks cross-origin mutations. */
export async function requireUser(req: Request): Promise<SessionUser> {
  assertSameOrigin(req);
  const user = await currentUser();
  if (!user) throw new ApiError(401, "Not signed in");
  return user;
}

export async function audit(userId: string | null, action: string, target?: string, meta?: Record<string, unknown>) {
  await db.insert(schema.auditLog).values({ userId, action, target, meta }).catch((e) => console.error("[audit]", e));
}
