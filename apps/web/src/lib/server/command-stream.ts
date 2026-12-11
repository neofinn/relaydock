import "server-only";
import { eq } from "drizzle-orm";
import type { ExecFrame } from "@relaydock/shared";
import { db, schema } from "./db";

/** Pipe gateway exec frames to an SSE client and record a user-initiated command run. */
export async function recordUserCommand(
  projectId: string,
  label: string,
  frames: AsyncIterable<ExecFrame>,
  send: (event: string, data: unknown) => void,
) {
  const [run] = await db.insert(schema.commandRuns).values({ projectId, source: "user", command: label }).returning({ id: schema.commandRuns.id });
  send("run", { id: run!.id });
  let output = "";
  let exitCode: number | null = null;
  let timedOut = false;
  try {
    for await (const f of frames) {
      if (f.type === "stdout" || f.type === "stderr") output += f.data;
      if (f.type === "exit") {
        exitCode = f.code;
        timedOut = f.timedOut;
      }
      send("frame", f);
    }
  } finally {
    await db
      .update(schema.commandRuns)
      .set({ output: output.slice(-200_000), exitCode, timedOut, finishedAt: new Date() })
      .where(eq(schema.commandRuns.id, run!.id));
  }
  return { exitCode };
}
