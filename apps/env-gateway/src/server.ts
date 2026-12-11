import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod";
import {
  CreateEnvironmentRequest,
  ENV_ID_RE,
  ExecRequest,
  GitCloneRequest,
  ListFilesRequest,
  ReadFileRequest,
  WriteFileRequest,
  type ExecFrame,
} from "@relaydock/shared";
import { authenticate, NonceCache } from "./auth.js";
import type { GatewayConfig } from "./config.js";
import { EnvironmentManager, HttpError } from "./docker.js";

const MAX_BODY = 12 * 1024 * 1024;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, "Body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function parse<T extends z.ZodTypeAny>(schema: T, raw: string): z.infer<T> {
  let data: unknown;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

async function streamFrames(res: ServerResponse, frames: AsyncIterable<ExecFrame>) {
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" });
  try {
    for await (const f of frames) res.write(JSON.stringify(f) + "\n");
  } catch (e) {
    res.write(JSON.stringify({ type: "error", message: (e as Error).message } satisfies ExecFrame) + "\n");
  }
  res.end();
}

export function createGatewayServer(cfg: GatewayConfig, envs: EnvironmentManager, log = console) {
  const nonces = new NonceCache();

  return createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://gateway.local");
    const started = Date.now();
    try {
      if (method === "GET" && url.pathname === "/healthz") return json(res, 200, { ok: true });

      const body = await readBody(req);
      const auth = authenticate(cfg.secret, nonces, req.headers, method, url.pathname + url.search, body);
      if (!auth.ok) throw new HttpError(401, `Unauthorized: ${auth.reason}`);

      const parts = url.pathname.split("/").filter(Boolean); // ["v1","environments",id?,action?,sub?]
      if (parts[0] !== "v1" || parts[1] !== "environments") throw new HttpError(404, "Not found");
      const id = parts[2];
      if (id !== undefined && !ENV_ID_RE.test(id)) throw new HttpError(400, "Invalid environment id");
      const action = parts.slice(3).join("/");

      const ac = new AbortController();
      res.on("close", () => ac.abort());

      if (!id) {
        if (method === "GET") return json(res, 200, { environments: await envs.list() });
        if (method === "POST") return json(res, 201, await envs.create(parse(CreateEnvironmentRequest, body)));
      } else if (!action) {
        if (method === "GET") return json(res, 200, await envs.get(id));
        if (method === "DELETE") {
          await envs.destroy(id, url.searchParams.get("keepVolume") === "1");
          return json(res, 200, { ok: true });
        }
      } else if (method === "POST") {
        switch (action) {
          case "start":
            return json(res, 200, await envs.start(id));
          case "stop":
            return json(res, 200, await envs.stop(id));
          case "exec": {
            const r = parse(ExecRequest, body);
            return streamFrames(
              res,
              envs.exec(id, ["sh", "-c", r.command], { cwd: r.cwd, timeoutSec: r.timeoutSec, env: r.env, signal: ac.signal }),
            );
          }
          case "files/read": {
            const r = parse(ReadFileRequest, body);
            return json(res, 200, await envs.readFile(id, r.path, r.maxBytes));
          }
          case "files/write": {
            const r = parse(WriteFileRequest, body);
            return json(res, 200, await envs.writeFile(id, r.path, r.content, r.createDirs ?? true));
          }
          case "files/list": {
            const r = parse(ListFilesRequest, body);
            return json(res, 200, await envs.listFiles(id, r.path, r.depth));
          }
          case "git/clone": {
            const { argv, env } = envs.cloneArgs(parse(GitCloneRequest, body));
            return streamFrames(res, envs.exec(id, argv, { env, timeoutSec: 1800, signal: ac.signal }));
          }
        }
      }
      throw new HttpError(404, "Not found");
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status >= 500) log.error(`[gateway] ${method} ${url.pathname}`, err);
      if (!res.headersSent) json(res, status, { error: err instanceof Error ? err.message : "Internal error" });
      else res.end();
    } finally {
      log.info?.(`[gateway] ${method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`);
    }
  });
}
