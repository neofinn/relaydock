import "server-only";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { env } from "./env";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function jsonError(err: unknown) {
  if (err instanceof ApiError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error("[api]", err);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

/** Wrap a route handler so ApiErrors become JSON responses. */
export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      return jsonError(err);
    }
  };
}

export async function body<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T>> {
  let data: unknown;
  try {
    data = await req.json();
  } catch {
    throw new ApiError(400, "Invalid JSON body");
  }
  const r = schema.safeParse(data);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return r.data;
}

/**
 * CSRF defence for cookie-authenticated mutations: the Origin (or Referer) must
 * match this app. Browsers always send Origin on cross-site POST/DELETE.
 */
export function assertSameOrigin(req: Request) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
  const origin = req.headers.get("origin") ?? (req.headers.get("referer") ? new URL(req.headers.get("referer")!).origin : null);
  const allowed = new Set([env.appUrl, new URL(req.url).origin]);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (host) {
    const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
    allowed.add(`${proto}://${host}`);
  }
  if (!origin || !allowed.has(origin)) throw new ApiError(403, "Cross-origin request blocked");
}

export function sse(stream: ReadableStream<Uint8Array>) {
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

export type Ctx<P extends string = "id"> = { params: Promise<Record<P, string>> };

/** Server-Sent Events response driven by an async producer. Closes when the producer returns. */
export function sseResponse(req: Request, produce: (send: (event: string, data: unknown) => void, signal: AbortSignal) => Promise<void>) {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      req.signal.addEventListener("abort", () => (closed = true));
      try {
        await produce(send, req.signal);
      } catch (e) {
        send("error", { error: e instanceof ApiError || e instanceof Error ? e.message : "Internal error" });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {}
      }
    },
  });
  return sse(stream);
}
