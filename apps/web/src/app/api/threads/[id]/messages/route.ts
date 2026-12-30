import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { sendOrQueue } from "@/lib/server/agent/runner";
import { findSecrets, redactSecrets } from "@/lib/secret-scan";
import { saveSecret } from "@/lib/server/user-secrets";

const Image = z.object({
  mediaType: z.enum(["image/jpeg", "image/png", "image/gif", "image/webp"]),
  /** Base64, at most ~3.7 MB of image (the phone shrinks photos before sending). */
  data: z.string().min(1).max(5_000_000).regex(/^[A-Za-z0-9+/=]+$/, "image data must be base64"),
});

/**
 * Starts a background run, or queues the message if the chat is busy (it runs when the current run finishes).
 * Progress arrives on GET /api/threads/:id/events.
 * Keys, tokens and passwords in the text are saved as encrypted secrets and replaced by their names before the model
 * sees the message, unless keepSecrets is set (the user chose "send as is").
 */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const b = await body(
    req,
    z.object({ text: z.string().trim().max(100_000).default(""), images: z.array(Image).max(6).optional(), keepSecrets: z.boolean().optional() }),
  );
  let text = b.text;
  const images = b.images ?? [];
  if (!text && !images.length) throw new ApiError(400, "Write a message or attach something");
  const saved: Array<{ name: string; service: string }> = [];
  if (!b.keepSecrets) {
    const found = findSecrets(text);
    for (const s of found) {
      await saveSecret(user.id, s.name, s.value, `Pasted in a chat (${s.service})`);
      saved.push({ name: s.name, service: s.service });
    }
    if (found.length) {
      text = redactSecrets(text, found);
      text += `\n\n(Saved privately as secret${found.length > 1 ? "s" : ""} ${found.map((s) => `$${s.name}`).join(", ")}: available as environment variables in project commands. Never print or echo the value.)`;
    }
  }
  const { queued } = await sendOrQueue(user.id, id, text || "(see the attached image)", images);
  return NextResponse.json({ ok: true, queued, secretsSaved: saved }, { status: 202 });
});
