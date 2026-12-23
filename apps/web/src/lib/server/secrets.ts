import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { env } from "./env";
import { hintFor, open, parseMasterKey, seal } from "./crypto";

export type SecretKind = "provider_api_key" | "github_token" | "mcp_token" | "mcp_oauth" | "gateway_secret" | "api_key" | "user_secret";

let cachedKey: Buffer | null = null;
function masterKey() {
  return (cachedKey ??= parseMasterKey(env.masterKey));
}
const aad = (userId: string, id: string, kind: string) => `relaydock:v1:${userId}:${id}:${kind}`;

/** Encrypt and store a secret. Returns its id. The plaintext never leaves the server. */
export async function putSecret(userId: string, kind: SecretKind, plaintext: string): Promise<string> {
  const id = randomUUID();
  const s = seal(masterKey(), plaintext, aad(userId, id, kind));
  await db.insert(schema.secrets).values({ id, userId, kind, ...s, hint: hintFor(plaintext) });
  return id;
}

export async function getSecret(userId: string, id: string): Promise<string> {
  const [row] = await db
    .select()
    .from(schema.secrets)
    .where(and(eq(schema.secrets.id, id), eq(schema.secrets.userId, userId)));
  if (!row) throw new Error("Secret not found");
  return open(masterKey(), row, aad(userId, row.id, row.kind));
}

export async function secretHint(userId: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  const [row] = await db
    .select({ hint: schema.secrets.hint })
    .from(schema.secrets)
    .where(and(eq(schema.secrets.id, id), eq(schema.secrets.userId, userId)));
  return row?.hint ?? null;
}

export async function deleteSecret(userId: string, id: string | null) {
  if (!id) return;
  await db.delete(schema.secrets).where(and(eq(schema.secrets.id, id), eq(schema.secrets.userId, userId)));
}
