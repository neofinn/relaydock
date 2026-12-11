import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { toolTitle, type TimelineItem, type ToolCallView } from "@/lib/events";
import { db, schema } from "../db";
import { displayFor, type ProviderKind } from "./providers";

type ToolCallRow = typeof schema.toolCalls.$inferSelect;

export async function toolCallView(row: ToolCallRow, run?: { output: string; exitCode: number | null }): Promise<ToolCallView> {
  if (run === undefined) {
    const [r] = await db
      .select({ output: schema.commandRuns.output, exitCode: schema.commandRuns.exitCode })
      .from(schema.commandRuns)
      .where(eq(schema.commandRuns.toolCallId, row.id))
      .limit(1);
    run = r;
  }
  return {
    id: row.id,
    toolUseId: row.toolUseId,
    name: row.name,
    title: toolTitle(row.name, row.input),
    input: row.input,
    risk: row.risk,
    reason: row.reason,
    status: row.status,
    result: row.result,
    isError: row.isError,
    inputError: row.inputError,
    output: run?.output ?? null,
    exitCode: run?.exitCode ?? null,
  };
}

export async function buildTimeline(threadId: string, kind: ProviderKind): Promise<TimelineItem[]> {
  const msgs = await db.select().from(schema.messages).where(eq(schema.messages.threadId, threadId)).orderBy(asc(schema.messages.seq));
  const calls = await db.select().from(schema.toolCalls).where(eq(schema.toolCalls.threadId, threadId));
  const runs = calls.length
    ? await db
        .select({ toolCallId: schema.commandRuns.toolCallId, output: schema.commandRuns.output, exitCode: schema.commandRuns.exitCode })
        .from(schema.commandRuns)
        .where(inArray(schema.commandRuns.toolCallId, calls.map((c) => c.id)))
    : [];
  const runByCall = new Map(runs.map((r) => [r.toolCallId!, { output: r.output, exitCode: r.exitCode }]));
  const callsByMessage = new Map<string, ToolCallRow[]>();
  for (const c of calls) callsByMessage.set(c.messageId, [...(callsByMessage.get(c.messageId) ?? []), c]);

  const display = displayFor(kind);
  const items: TimelineItem[] = [];
  for (const m of msgs) {
    const d = display(m.native);
    if (d.role === "tool") continue;
    if (d.role === "user") {
      if (d.text) items.push({ kind: "user", id: m.id, text: d.text });
      continue;
    }
    if (d.text || d.thinking) items.push({ kind: "assistant", id: m.id, text: d.text, thinking: d.thinking });
    const mc = (callsByMessage.get(m.id) ?? []).sort((a, b) => a.position - b.position);
    for (const c of mc) items.push({ kind: "tool", id: c.id, call: await toolCallView(c, runByCall.get(c.id) ?? { output: "", exitCode: null }) });
  }
  return items.map((i) => (i.kind === "tool" && i.call.output === "" ? { ...i, call: { ...i.call, output: null } } : i));
}
