import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { ApiError, body, route } from "@/lib/server/http";
import { discoverApi } from "@/lib/server/api-discovery";

export const maxDuration = 60;

/** Work out an API from a link (website, docs page or base URL) and/or a key. Stores nothing. */
export const POST = route(async (req: Request) => {
  await requireUser(req);
  const b = await body(req, z.object({ url: z.string().max(1000).default(""), key: z.string().max(8192).optional() }));
  if (!b.url.trim() && !b.key?.trim()) throw new ApiError(400, "Paste a link to the API, its docs or its website");
  try {
    return NextResponse.json(await discoverApi(b.url, b.key?.trim() || undefined));
  } catch (e) {
    throw new ApiError(400, e instanceof Error ? e.message : "Couldn't recognise that API");
  }
});
