import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { ApiError } from "./http";
import { GatewayClient } from "./gateway-client";

export async function loadProject(userId: string, id: string) {
  const [p] = await db.select().from(schema.projects).where(and(eq(schema.projects.id, id), eq(schema.projects.userId, userId)));
  if (!p) throw new ApiError(404, "Project not found");
  return p;
}

export async function projectGateway(userId: string, p: { gatewayId: string | null }) {
  if (!p.gatewayId) throw new ApiError(400, "This project has no VPS gateway. Add one in Settings.");
  return GatewayClient.forGateway(userId, p.gatewayId);
}

export async function syncEnvState(projectId: string, state: string) {
  await db.update(schema.projects).set({ envState: state, updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
}
