import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  ExecFrame,
  SIGNATURE_HEADERS,
  sign,
  type CreateEnvironmentRequest,
  type EnvironmentInfo,
  type ExecRequest,
  type GitCloneRequest,
  type HostExecRequest,
  type HostInfo,
  type HostUploadRequest,
  type HostUploadResponse,
  type ListFilesResponse,
  type ReadFileResponse,
} from "@relaydock/shared";
import { db, schema } from "./db";
import { getSecret } from "./secrets";
import { ApiError } from "./http";
import { assertSafeOutboundUrl } from "./url-guard";

/** Signed HTTP client for a user's Docker Environment Gateway. */
export class GatewayClient {
  constructor(
    private baseUrl: string,
    private secret: string,
  ) {}

  static async forGateway(userId: string, gatewayId: string) {
    const [gw] = await db
      .select()
      .from(schema.gateways)
      .where(and(eq(schema.gateways.id, gatewayId), eq(schema.gateways.userId, userId)));
    if (!gw) throw new ApiError(404, "Gateway not found");
    await assertSafeOutboundUrl(gw.url);
    return new GatewayClient(gw.url, await getSecret(userId, gw.secretId));
  }

  private async request(method: string, path: string, payload?: unknown, signal?: AbortSignal): Promise<Response> {
    const body = payload === undefined ? "" : JSON.stringify(payload);
    const ts = String(Date.now());
    const nonce = randomBytes(16).toString("hex");
    const url = new URL(path, this.baseUrl.replace(/\/?$/, "/"));
    const signedPath = url.pathname + url.search;
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        // Never through Next's fetch cache: gateway answers are live, and file downloads can be large.
        cache: "no-store",
        body: body || undefined,
        signal,
        headers: {
          "content-type": "application/json",
          [SIGNATURE_HEADERS.timestamp]: ts,
          [SIGNATURE_HEADERS.nonce]: nonce,
          [SIGNATURE_HEADERS.signature]: sign(this.secret, ts, nonce, method, signedPath, body),
        },
      });
    } catch (e) {
      throw new ApiError(502, `Environment gateway unreachable: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const msg = await res.json().then((j: { error?: string }) => j.error).catch(() => res.statusText);
      throw new ApiError(res.status === 401 ? 502 : res.status, `Gateway: ${msg}`);
    }
    return res;
  }

  private async json<T>(method: string, path: string, payload?: unknown): Promise<T> {
    return (await this.request(method, path, payload)).json() as Promise<T>;
  }

  health() {
    return fetch(new URL("healthz", this.baseUrl.replace(/\/?$/, "/"))).then((r) => r.ok).catch(() => false);
  }
  list() {
    return this.json<{ environments: EnvironmentInfo[] }>("GET", "v1/environments");
  }
  get(id: string) {
    return this.json<EnvironmentInfo>("GET", `v1/environments/${id}`);
  }
  create(req: CreateEnvironmentRequest) {
    return this.json<EnvironmentInfo>("POST", "v1/environments", req);
  }
  start(id: string) {
    return this.json<EnvironmentInfo>("POST", `v1/environments/${id}/start`, {});
  }
  stop(id: string) {
    return this.json<EnvironmentInfo>("POST", `v1/environments/${id}/stop`, {});
  }
  destroy(id: string) {
    return this.json<{ ok: true }>("DELETE", `v1/environments/${id}`);
  }
  readFile(id: string, path: string, maxBytes?: number) {
    return this.json<ReadFileResponse>("POST", `v1/environments/${id}/files/read`, { path, maxBytes });
  }
  appendFile(id: string, path: string, offset: number, data: string) {
    return this.json<{ path: string; size: number }>("POST", `v1/environments/${id}/files/append`, { path, offset, data });
  }

  writeFile(id: string, path: string, content: string) {
    return this.json<{ path: string; bytes: number }>("POST", `v1/environments/${id}/files/write`, { path, content });
  }
  listFiles(id: string, path = ".", depth?: number) {
    return this.json<ListFilesResponse>("POST", `v1/environments/${id}/files/list`, { path, depth });
  }

  /** A workspace file's bytes (binary-safe). {@code end} is inclusive; the response carries x-file-size. */
  rawFile(id: string, path: string, range?: { start: number; end?: number }, signal?: AbortSignal) {
    const q = new URLSearchParams({ path });
    if (range) {
      q.set("start", String(range.start));
      if (range.end !== undefined) q.set("end", String(range.end));
    }
    return this.request("GET", `v1/environments/${id}/files/raw?${q}`, undefined, signal);
  }

  async *exec(id: string, req: ExecRequest, signal?: AbortSignal) {
    yield* this.frames(await this.request("POST", `v1/environments/${id}/exec`, req, signal));
  }
  /** Whether this gateway runs commands on its host (RD_HOST_EXEC=1). Older gateways answer 404: treated as off. */
  async hostInfo(): Promise<HostInfo> {
    try {
      return await this.json<HostInfo>("GET", "v1/host");
    } catch {
      return { hostExec: false };
    }
  }
  /** Run a command on the gateway's host (root) for the server technician. */
  async *hostExec(req: HostExecRequest, signal?: AbortSignal) {
    yield* this.frames(await this.request("POST", "v1/host/exec", req, signal));
  }
  /** Append a chunk of a file to the gateway host's uploads directory, for the server technician. */
  hostUpload(req: HostUploadRequest) {
    return this.json<HostUploadResponse>("POST", "v1/host/upload", req);
  }
  async *clone(id: string, req: GitCloneRequest, signal?: AbortSignal) {
    yield* this.frames(await this.request("POST", `v1/environments/${id}/git/clone`, req, signal));
  }

  private async *frames(res: Response): AsyncGenerator<ExecFrame> {
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        const parsed = ExecFrame.safeParse(JSON.parse(line));
        if (parsed.success) yield parsed.data;
      }
    }
  }
}

/** Stable environment id for a project: rd-<envId> container on the gateway. */
export function envIdForProject(projectId: string) {
  return `p-${projectId.replace(/-/g, "").slice(0, 20)}`;
}
