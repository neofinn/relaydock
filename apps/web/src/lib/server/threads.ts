import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { ApiError } from "./http";

export async function loadThread(userId: string, id: string) {
  const [t] = await db.select().from(schema.threads).where(and(eq(schema.threads.id, id), eq(schema.threads.userId, userId)));
  if (!t) throw new ApiError(404, "Chat not found");
  return t;
}
