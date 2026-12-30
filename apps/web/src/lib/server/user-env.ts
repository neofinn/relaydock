import "server-only";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db, schema } from "./db";
import { GatewayClient } from "./gateway-client";
import { isStudioImage } from "./agent/skills";
import type { ProjectContext } from "./agent/tools";

/**
 * A project environment to run helpers in (skills, the browser) when there is no project at hand: a studio project
 * first, then the most recently used. Started if it is stopped. Resolves lazily and once, on first use.
 */
export function lazyUserEnvironment(userId: string, preferProjectId?: string | null) {
  let found: Promise<ProjectContext | string> | null = null;
  return () => (found ??= resolve(userId, preferProjectId));
}

async function resolve(userId: string, preferProjectId?: string | null): Promise<ProjectContext | string> {
  const projects = await db
    .select({ id: schema.projects.id, envId: schema.projects.envId, gatewayId: schema.projects.gatewayId, image: schema.projects.image })
    .from(schema.projects)
    .where(and(eq(schema.projects.userId, userId), isNotNull(schema.projects.gatewayId)))
    .orderBy(desc(schema.projects.updatedAt))
    .limit(20);
  const p = projects.find((x) => x.id === preferProjectId) ?? projects.find((x) => isStudioImage(x.image)) ?? projects[0];
  if (!p?.gatewayId) return "This needs a project environment: create a project (Projects → New) first.";
  const gateway = await GatewayClient.forGateway(userId, p.gatewayId);
  const info = await gateway.get(p.envId).catch(() => null);
  if (!info || info.state === "missing") return "This needs a project environment: open a project and create its environment first.";
  if (info.state !== "running") await gateway.start(p.envId);
  return { projectId: p.id, envId: p.envId, gateway };
}
