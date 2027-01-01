import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError, body, route } from "@/lib/server/http";
import { teamComplete } from "@/lib/server/team-bridge";
import { fromOpenAI, modelRef, openclawOwner, rememberTurn, type OpenAIMessage } from "@/lib/server/openclaw-bridge";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

/** OpenAI-compatible chat completions for the bundled OpenClaw, answered by the owner's RelayDock model. */
const Body = z.object({
  model: z.string().max(300).optional(),
  messages: z.array(z.object({ role: z.string() }).passthrough()).min(1).max(5000),
  tools: z
    .array(z.object({ type: z.string().optional(), function: z.object({ name: z.string().min(1).max(128), description: z.string().max(20000).optional(), parameters: z.record(z.string(), z.unknown()).optional() }) }))
    .max(512)
    .optional(),
  stream: z.boolean().optional(),
  stream_options: z.object({ include_usage: z.boolean().optional() }).passthrough().optional(),
  reasoning_effort: z.string().max(20).optional(),
});

const FINISH: Record<string, string> = { tool_use: "tool_calls", max_tokens: "length", end_turn: "stop" };

export const POST = route(async (req: Request) => {
  const userId = await openclawOwner(req);
  const b = await body(req, Body);
  const { system, messages } = fromOpenAI(b.messages as unknown as OpenAIMessage[]);
  const call = (onText?: (t: string) => void) =>
    teamComplete(
      userId,
      {
        model: modelRef(b.model, b.reasoning_effort),
        system,
        messages,
        tools: (b.tools ?? []).map((t) => ({ name: t.function.name, description: t.function.description ?? "", parameters: t.function.parameters ?? { type: "object", properties: {} } })),
      },
      onText,
    );
  const id = `chatcmpl-${randomUUID()}`;
  const created = Math.floor(Date.now() / 1000);
  const model = b.model || "default";
  const toolCalls = (r: Awaited<ReturnType<typeof call>> & { ok: true }) =>
    r.tool_calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.arguments) } }));
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

  if (!b.stream) {
    let r;
    try {
      r = await call();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      return NextResponse.json({ error: { message: (e as Error).message.slice(0, 1000), type: "upstream_error" } }, { status: 502 });
    }
    if (!r.ok) return NextResponse.json({ error: { message: r.error, type: "refusal" } }, { status: 400 });
    rememberTurn(r.tool_calls.map((c) => c.id), r.raw);
    const tc = toolCalls(r);
    return NextResponse.json({
      id,
      object: "chat.completion",
      created,
      model,
      choices: [{ index: 0, message: { role: "assistant", content: r.text || null, ...(tc.length ? { tool_calls: tc } : {}) }, finish_reason: FINISH[r.stop] }],
      usage,
    });
  }

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
      const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
        send({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason: finish }] });
      // Models can think for a while before writing: keep the connection open.
      const ping = setInterval(() => controller.enqueue(enc.encode(": keep-alive\n\n")), 15_000);
      try {
        chunk({ role: "assistant", content: "" });
        const r = await call((t) => chunk({ content: t }));
        if (!r.ok) send({ error: { message: r.error, type: "refusal" } });
        else {
          rememberTurn(r.tool_calls.map((c) => c.id), r.raw);
          const tc = toolCalls(r);
          if (tc.length) chunk({ tool_calls: tc.map((c, index) => ({ index, ...c })) });
          chunk({}, FINISH[r.stop]);
          if (b.stream_options?.include_usage) send({ id, object: "chat.completion.chunk", created, model, choices: [], usage });
        }
      } catch (e) {
        send({ error: { message: (e as Error).message.slice(0, 1000), type: "upstream_error" } });
      } finally {
        clearInterval(ping);
        controller.enqueue(enc.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
});
