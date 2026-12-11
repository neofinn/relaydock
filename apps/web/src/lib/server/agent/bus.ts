import "server-only";
import type { RunEvent } from "@/lib/events";

/**
 * In-process pub/sub for live run events, keyed by thread. Runs execute in the
 * background independent of any HTTP connection, so an iPhone that backgrounds
 * the PWA can reconnect and replay the current turn.
 *
 * Single-instance by design; for horizontal scaling swap this for Postgres
 * LISTEN/NOTIFY or Redis pub/sub.
 */
interface Channel {
  buffer: RunEvent[];
  listeners: Set<(e: RunEvent) => void>;
  abort: AbortController | null;
}

const g = globalThis as unknown as { __rdBus?: Map<string, Channel> };
const channels = (g.__rdBus ??= new Map());

function channel(threadId: string): Channel {
  let c = channels.get(threadId);
  if (!c) channels.set(threadId, (c = { buffer: [], listeners: new Set(), abort: null }));
  return c;
}

export function publish(threadId: string, event: RunEvent) {
  const c = channel(threadId);
  if (event.type === "turn_start") c.buffer = [];
  c.buffer.push(event);
  if (c.buffer.length > 5000) c.buffer.splice(0, c.buffer.length - 5000);
  for (const l of c.listeners) l(event);
}

export function subscribe(threadId: string, listener: (e: RunEvent) => void, replay = true) {
  const c = channel(threadId);
  if (replay) for (const e of c.buffer) listener(e);
  c.listeners.add(listener);
  return () => {
    c.listeners.delete(listener);
  };
}

export function setAbort(threadId: string, ac: AbortController | null) {
  channel(threadId).abort = ac;
}

export function abortRun(threadId: string): boolean {
  const c = channels.get(threadId);
  if (!c?.abort) return false;
  c.abort.abort();
  return true;
}
