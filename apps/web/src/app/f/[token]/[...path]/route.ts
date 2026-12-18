import { contentTypeFor, parseRange, verifyFileLink } from "@/lib/server/file-links";
import { ApiError, route } from "@/lib/server/http";
import { loadProject, projectGateway } from "@/lib/server/projects";

/**
 * A project file served from its environment: /f/<signed link>/<path in /workspace>. Used for artifacts (videos,
 * images, page previews, downloads). The path is part of the URL so a page's relative links (style.css, assets/…)
 * resolve to files next to it. Everything is served as an isolated, sandboxed document: a page or SVG can't reach
 * the app, its cookies or its API.
 */
type Ctx = { params: Promise<{ token: string; path: string[] }> };

const SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-presentation; frame-ancestors 'self'";

async function serve(req: Request, ctx: Ctx, head: boolean) {
  const { token, path } = await ctx.params;
  const { userId, projectId } = verifyFileLink(token);
  const parts = path.map((p) => decodeURIComponent(p));
  if (!parts.length || parts.some((p) => !p || p === "." || p === ".." || p.includes("\0"))) throw new ApiError(400, "Invalid path");
  const file = parts.join("/");
  const project = await loadProject(userId, projectId);
  const gw = await projectGateway(userId, project);

  // The size first (one byte), unless the whole file is wanted.
  const wantRange = req.headers.get("range");
  let size: number;
  let range: { start: number; end: number } | null = null;
  if (wantRange || head) {
    const probe = await gw.rawFile(project.envId, file, { start: 0, end: 0 });
    size = Number(probe.headers.get("x-file-size"));
    await probe.arrayBuffer(); // one byte: read it so the connection is released
    const r = parseRange(wantRange, size);
    if (r === "invalid") return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    range = r;
  } else size = -1;

  const name = parts[parts.length - 1]!;
  const download = new URL(req.url).searchParams.has("download");
  const headers = new Headers({
    "content-type": contentTypeFor(file),
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=300",
    "content-security-policy": SANDBOX,
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "content-disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
  });
  if (head) {
    headers.set("content-length", String(range ? range.end - range.start + 1 : size));
    if (range) headers.set("content-range", `bytes ${range.start}-${range.end}/${size}`);
    return new Response(null, { status: range ? 206 : 200, headers });
  }
  const res = await gw.rawFile(project.envId, file, range ?? undefined, req.signal);
  const total = Number(res.headers.get("x-file-size"));
  headers.set("content-length", res.headers.get("content-length") ?? "0");
  if (range) headers.set("content-range", `bytes ${range.start}-${range.end}/${total}`);
  return new Response(res.body, { status: range ? 206 : 200, headers });
}

export const GET = route((req: Request, ctx: Ctx) => serve(req, ctx, false));
export const HEAD = route((req: Request, ctx: Ctx) => serve(req, ctx, true));
