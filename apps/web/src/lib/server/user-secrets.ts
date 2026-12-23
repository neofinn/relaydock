import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { ApiError } from "./http";
import { deleteSecret, getSecret, putSecret } from "./secrets";
import { SECRET_NAME_RE } from "@/lib/secret-scan";

export interface SecretView {
  id: string;
  name: string;
  note: string;
  hint: string;
  createdAt: Date;
}

/** The user's saved secrets: names and the last four characters only. */
export async function listSecrets(userId: string): Promise<SecretView[]> {
  return db
    .select({ id: schema.userSecrets.id, name: schema.userSecrets.name, note: schema.userSecrets.note, hint: schema.secrets.hint, createdAt: schema.userSecrets.createdAt })
    .from(schema.userSecrets)
    .innerJoin(schema.secrets, eq(schema.secrets.id, schema.userSecrets.secretId))
    .where(eq(schema.userSecrets.userId, userId))
    .orderBy(asc(schema.userSecrets.name));
}

/** Save (or replace) a named secret, encrypted. */
export async function saveSecret(userId: string, name: string, value: string, note = "") {
  if (!SECRET_NAME_RE.test(name)) throw new ApiError(400, "Name: capital letters, digits and _ only, e.g. GITHUB_TOKEN");
  if (!value || value.length > 16_384) throw new ApiError(400, "The secret must be 1–16384 characters");
  const secretId = await putSecret(userId, "user_secret", value);
  const [old] = await db
    .select()
    .from(schema.userSecrets)
    .where(and(eq(schema.userSecrets.userId, userId), eq(schema.userSecrets.name, name)));
  if (old) {
    await db.update(schema.userSecrets).set({ secretId, note: note || old.note }).where(eq(schema.userSecrets.id, old.id));
    await deleteSecret(userId, old.secretId);
    return { id: old.id, name, replaced: true };
  }
  const [row] = await db.insert(schema.userSecrets).values({ userId, name, note, secretId }).returning({ id: schema.userSecrets.id });
  return { id: row!.id, name, replaced: false };
}

export async function removeSecret(userId: string, id: string) {
  const [row] = await db
    .delete(schema.userSecrets)
    .where(and(eq(schema.userSecrets.id, id), eq(schema.userSecrets.userId, userId)))
    .returning();
  if (!row) throw new ApiError(404, "Secret not found");
  await deleteSecret(userId, row.secretId);
}

/** Every saved secret as NAME → value, for the environment of commands the assistant runs. */
export async function secretEnv(userId: string): Promise<Record<string, string>> {
  const rows = await db.select().from(schema.userSecrets).where(eq(schema.userSecrets.userId, userId));
  const out: Record<string, string> = {};
  for (const r of rows) {
    try {
      out[r.name] = await getSecret(userId, r.secretId);
    } catch {
      /* a secret that no longer decrypts is skipped */
    }
  }
  return out;
}

/** Output with any secret value replaced by [secret NAME], so command output never shows a key to the model. */
export function scrub(text: string, env: Record<string, string>) {
  let out = text;
  for (const [name, value] of Object.entries(env).sort((a, b) => b[1].length - a[1].length))
    if (value.length >= 6 && out.includes(value)) out = out.split(value).join(`[secret ${name}]`);
  return out;
}
