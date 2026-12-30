import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { ApiError, body, route } from "@/lib/server/http";
import { addMemory, listMemories } from "@/lib/server/memory";

/** What the assistant remembers about you across chats. */
export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  return NextResponse.json({ memories: await listMemories(user.id) });
});

export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(req, z.object({ text: z.string().trim().min(1).max(500) }));
  try {
    return NextResponse.json(await addMemory(user.id, b.text), { status: 201 });
  } catch (e) {
    throw new ApiError(400, (e as Error).message);
  }
});
