import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "./db";

/** What the assistant remembers about a user across chats. Kept short: it is read into every chat's instructions. */
export const MAX_MEMORIES = 100;
export const MAX_MEMORY_CHARS = 500;

export async function listMemories(userId: string) {
  return db
    .select({ id: schema.memories.id, text: schema.memories.text, createdAt: schema.memories.createdAt })
    .from(schema.memories)
    .where(eq(schema.memories.userId, userId))
    .orderBy(asc(schema.memories.createdAt));
}

export async function addMemory(userId: string, text: string) {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_MEMORY_CHARS);
  if (!clean) throw new Error("Nothing to remember.");
  const all = await listMemories(userId);
  if (all.some((m) => m.text.toLowerCase() === clean.toLowerCase())) return all.find((m) => m.text.toLowerCase() === clean.toLowerCase())!;
  if (all.length >= MAX_MEMORIES) throw new Error(`Memory is full (${MAX_MEMORIES} notes). Forget an outdated one first.`);
  const [row] = await db.insert(schema.memories).values({ userId, text: clean }).returning();
  return row!;
}

export async function deleteMemory(userId: string, id: string) {
  const rows = await db
    .delete(schema.memories)
    .where(and(eq(schema.memories.id, id), eq(schema.memories.userId, userId)))
    .returning({ id: schema.memories.id });
  return rows.length > 0;
}
