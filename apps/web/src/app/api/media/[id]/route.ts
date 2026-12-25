import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { db, schema } from "@/lib/server/db";
import { ApiError, route, type Ctx } from "@/lib/server/http";

/**
 * An image or video the assistant made (generate_image / generate_video), for its owner only. Supports Range requests,
 * which iPhone Safari needs to play video. ?download=1 saves it as a file.
 */
export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) throw new ApiError(404, "Not found");
  const [m] = await db
    .select()
    .from(schema.media)
    .where(and(eq(schema.media.id, id), eq(schema.media.userId, user.id)));
  if (!m) throw new ApiError(404, "Not found");
  const bytes = m.bytes;
  const total = bytes.length;
  const ext = m.mimeType.split("/")[1]?.replace("jpeg", "jpg") ?? (m.kind === "video" ? "mp4" : "png");
  const headers: Record<string, string> = {
    "content-type": m.mimeType,
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
  };
  if (new URL(req.url).searchParams.get("download") === "1") headers["content-disposition"] = `attachment; filename="relaydock-${m.kind}-${m.id.slice(0, 8)}.${ext}"`;
  const range = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : total - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : total - 1;
    start = Math.max(0, start);
    end = Math.min(end, total - 1);
    if (start > end || start >= total) return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
    return new Response(new Uint8Array(bytes.subarray(start, end + 1)), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${total}`, "content-length": String(end - start + 1) },
    });
  }
  return new Response(new Uint8Array(bytes), { headers: { ...headers, "content-length": String(total) } });
});
