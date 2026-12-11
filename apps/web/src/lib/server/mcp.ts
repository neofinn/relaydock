import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { and, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { getSecret } from "./secrets";
import { assertSafeOutboundUrl } from "./url-guard";

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string };
}

export interface McpConnection {
  connectorId: string;
  connectorName: string;
  autoApproveReads: boolean;
  client: Client;
  tools: McpToolInfo[];
}

/** Connect to a remote MCP server (Streamable HTTP, falling back to legacy SSE). */
export async function connectMcp(url: string, token: string | null): Promise<Client> {
  const safe = await assertSafeOutboundUrl(url);
  const requestInit: RequestInit = token ? { headers: { Authorization: `Bearer ${token}` } } : {};
  const client = new Client({ name: "relaydock", version: "0.1.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(safe, { requestInit }));
  } catch {
    const legacy = new Client({ name: "relaydock", version: "0.1.0" });
    await legacy.connect(new SSEClientTransport(safe, { requestInit }));
    return legacy;
  }
  return client;
}

export async function listAllTools(client: Client): Promise<McpToolInfo[]> {
  const tools: McpToolInfo[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined);
    tools.push(...(page.tools as McpToolInfo[]));
    cursor = page.nextCursor;
  } while (cursor && tools.length < 500);
  return tools;
}

/** Open connections to all of a user's enabled connectors. Failures are reported, not thrown. */
export async function openUserConnectors(userId: string) {
  const rows = await db
    .select()
    .from(schema.mcpConnectors)
    .where(and(eq(schema.mcpConnectors.userId, userId), eq(schema.mcpConnectors.enabled, true)));
  const connections: McpConnection[] = [];
  const errors: string[] = [];
  await Promise.all(
    rows.map(async (row) => {
      try {
        const token = row.secretId ? await getSecret(userId, row.secretId) : null;
        const client = await connectMcp(row.url, token);
        connections.push({
          connectorId: row.id,
          connectorName: row.name,
          autoApproveReads: row.autoApproveReads,
          client,
          tools: await listAllTools(client),
        });
      } catch (e) {
        errors.push(`${row.name}: ${(e as Error).message}`);
      }
    }),
  );
  connections.sort((a, b) => a.connectorName.localeCompare(b.connectorName));
  return {
    connections,
    errors,
    close: () => Promise.all(connections.map((c) => c.client.close().catch(() => {}))),
  };
}
