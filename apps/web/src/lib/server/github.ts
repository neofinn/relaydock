import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "./db";
import { deleteSecret, getSecret, putSecret } from "./secrets";
import { audit } from "./auth";
import { ApiError } from "./http";

const API = "https://api.github.com";

export async function githubToken(userId: string): Promise<string | null> {
  const [conn] = await db.select().from(schema.githubConnections).where(eq(schema.githubConnections.userId, userId));
  return conn ? getSecret(userId, conn.secretId) : null;
}

export async function gh<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      "user-agent": "relaydock",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  });
  if (!res.ok) {
    const msg = await res.json().then((j: { message?: string }) => j.message).catch(() => res.statusText);
    throw new ApiError(res.status === 401 ? 400 : res.status, `GitHub: ${msg}`);
  }
  return res.status === 204 ? (undefined as T) : (res.json() as Promise<T>);
}

export async function whoami(token: string) {
  const res = await fetch(`${API}/user`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "relaydock" },
  });
  if (!res.ok) throw new ApiError(400, "GitHub rejected the token");
  const user = (await res.json()) as { login: string };
  return { login: user.login, scopes: res.headers.get("x-oauth-scopes") };
}

export interface RepoSummary {
  full_name: string;
  private: boolean;
  default_branch: string;
  clone_url: string;
  description: string | null;
  pushed_at: string;
}

export function isGithubUrl(url: string) {
  try {
    return new URL(url).hostname === "github.com";
  } catch {
    return false;
  }
}

export async function saveGithubToken(userId: string, token: string, method: "pat" | "oauth") {
  const { login, scopes } = await whoami(token);
  const [old] = await db.select().from(schema.githubConnections).where(eq(schema.githubConnections.userId, userId));
  const secretId = await putSecret(userId, "github_token", token);
  await db
    .insert(schema.githubConnections)
    .values({ userId, login, method, scopes, secretId })
    .onConflictDoUpdate({ target: schema.githubConnections.userId, set: { login, method, scopes, secretId } });
  if (old) await deleteSecret(userId, old.secretId);
  await audit(userId, "github.connect", login, { method });
  return login;
}

