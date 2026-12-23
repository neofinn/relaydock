import Docker from "dockerode";
import { PassThrough, type Duplex, type Writable } from "node:stream";
import { posix } from "node:path";
import {
  resolveWorkspacePath,
  WORKSPACE_ROOT,
  type CreateEnvironmentRequest,
  type EnvironmentInfo,
  type ExecFrame,
  type GitCloneRequest,
  type ListFilesResponse,
  type ReadFileResponse,
} from "@relaydock/shared";
import { imageAllowed, type GatewayConfig } from "./config.js";

const LABEL = "dev.relaydock.env";
/** Where server-wide skills appear inside an environment. */
export const SERVER_SKILLS_PATH = "/opt/server-skills";
const names = (id: string) => ({ container: `rd-${id}`, network: `rd-${id}-net`, volume: `rd-${id}-ws` });

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function wsPath(input: string): string {
  try {
    return resolveWorkspacePath(input);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { statusCode?: number }).statusCode === 404;
}

export class EnvironmentManager {
  constructor(
    private docker: Docker,
    private cfg: GatewayConfig,
  ) {}

  private async ensureImage(image: string) {
    try {
      await this.docker.getImage(image).inspect();
    } catch (err) {
      if (!isNotFound(err)) throw err;
      const stream = await this.docker.pull(image);
      await new Promise<void>((resolve, reject) =>
        this.docker.modem.followProgress(stream, (e: Error | null) => (e ? reject(e) : resolve())),
      );
    }
  }

  async list(): Promise<EnvironmentInfo[]> {
    const containers = await this.docker.listContainers({ all: true, filters: { label: [`${LABEL}=1`] } });
    return Promise.all(
      containers.map((c) => this.get(c.Labels?.["dev.relaydock.env.id"] ?? c.Names[0]!.replace(/^\/rd-/, ""))),
    );
  }

  async get(id: string): Promise<EnvironmentInfo> {
    try {
      const info = await this.docker.getContainer(names(id).container).inspect();
      const s = info.State;
      const state = s.Running ? "running" : s.Status === "created" ? "creating" : s.Status === "dead" ? "error" : "stopped";
      return {
        id,
        state,
        image: info.Config.Image,
        containerId: info.Id,
        createdAt: info.Created,
        cpus: info.HostConfig.NanoCpus ? info.HostConfig.NanoCpus / 1e9 : null,
        memoryMb: info.HostConfig.Memory ? Math.round(info.HostConfig.Memory / 1024 / 1024) : null,
      };
    } catch (err) {
      if (isNotFound(err)) return { id, state: "missing", image: "", containerId: null, createdAt: null, cpus: null, memoryMb: null };
      throw err;
    }
  }

  async create(req: CreateEnvironmentRequest): Promise<EnvironmentInfo> {
    const image = req.image ?? this.cfg.defaultImage;
    if (!imageAllowed(image, this.cfg.allowedImages)) throw new HttpError(400, `Image not in RD_ALLOWED_IMAGES: ${image}`);
    const existing = await this.get(req.id);
    if (existing.state !== "missing") throw new HttpError(409, `Environment ${req.id} already exists`);
    const count = (await this.docker.listContainers({ all: true, filters: { label: [`${LABEL}=1`] } })).length;
    if (count >= this.cfg.maxEnvironments) throw new HttpError(429, `Environment limit reached (${this.cfg.maxEnvironments})`);

    await this.ensureImage(image);
    const n = names(req.id);
    const labels = { ...(req.labels ?? {}), [LABEL]: "1", "dev.relaydock.env.id": req.id };

    // Dedicated bridge network per environment: containers of different projects cannot reach each other.
    await this.docker.createNetwork({
      Name: n.network,
      Driver: "bridge",
      Labels: labels,
      Options: { "com.docker.network.bridge.enable_icc": "false" },
    });
    await this.docker.createVolume({ Name: n.volume, Labels: labels });

    // One-shot helper so the unprivileged workspace user owns the volume root,
    // whatever image is used. No network, removed right after.
    const init = await this.docker.createContainer({
      Image: image,
      User: "0:0",
      Entrypoint: ["/bin/sh", "-c"],
      Cmd: [`chown ${this.cfg.containerUser} ${WORKSPACE_ROOT} && chmod 0755 ${WORKSPACE_ROOT}`],
      Labels: labels,
      HostConfig: {
        NetworkMode: "none",
        AutoRemove: false,
        Mounts: [{ Type: "volume", Source: n.volume, Target: WORKSPACE_ROOT }],
      },
    });
    try {
      await init.start();
      const res = (await init.wait()) as { StatusCode: number };
      if (res.StatusCode !== 0) throw new HttpError(500, "Failed to initialise workspace volume");
    } finally {
      await init.remove({ force: true }).catch(() => {});
    }

    const cpus = req.cpus ?? this.cfg.defaultCpus;
    const memoryMb = req.memoryMb ?? this.cfg.defaultMemoryMb;
    const container = await this.docker.createContainer({
      name: n.container,
      Image: image,
      Entrypoint: ["/bin/sh", "-c"],
      Cmd: ["trap 'exit 0' TERM INT; while :; do sleep 3600 & wait $!; done"],
      User: this.cfg.containerUser,
      WorkingDir: WORKSPACE_ROOT,
      Hostname: req.id.slice(0, 63),
      Env: ["HOME=/workspace", "TERM=xterm-256color", "CI=1"],
      Labels: labels,
      HostConfig: {
        NetworkMode: n.network,
        Mounts: [{ Type: "volume", Source: n.volume, Target: WORKSPACE_ROOT }],
        // Skills the server technician installed for every project (created on the host if missing).
        ...(this.cfg.serverSkillsDir ? { Binds: [`${this.cfg.serverSkillsDir}:${SERVER_SKILLS_PATH}:ro`] } : {}),
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges:true"],
        PidsLimit: this.cfg.pidsLimit,
        Memory: memoryMb * 1024 * 1024,
        MemorySwap: memoryMb * 1024 * 1024,
        NanoCpus: Math.round(cpus * 1e9),
        Init: true,
        RestartPolicy: { Name: "unless-stopped" },
        Tmpfs: { "/tmp": "rw,nosuid,nodev,size=512m" },
        LogConfig: { Type: "json-file", Config: { "max-size": "10m", "max-file": "2" } },
        ...(this.cfg.runtime ? { Runtime: this.cfg.runtime } : {}),
      },
    });
    await container.start();
    return this.get(req.id);
  }

  async start(id: string) {
    await this.requireContainer(id).start().catch((e) => {
      if ((e as { statusCode?: number }).statusCode !== 304) throw e;
    });
    return this.get(id);
  }

  async stop(id: string) {
    await this.requireContainer(id).stop({ t: 5 }).catch((e) => {
      if ((e as { statusCode?: number }).statusCode !== 304) throw e;
    });
    return this.get(id);
  }

  async destroy(id: string, keepVolume = false) {
    const n = names(id);
    await this.docker.getContainer(n.container).remove({ force: true }).catch((e) => {
      if (!isNotFound(e)) throw e;
    });
    await this.docker.getNetwork(n.network).remove().catch((e) => {
      if (!isNotFound(e)) throw e;
    });
    if (!keepVolume) {
      await this.docker.getVolume(n.volume).remove().catch((e) => {
        if (!isNotFound(e)) throw e;
      });
    }
  }

  private requireContainer(id: string) {
    return this.docker.getContainer(names(id).container);
  }

  private async requireRunning(id: string) {
    const info = await this.get(id);
    if (info.state === "missing") throw new HttpError(404, `Environment ${id} not found`);
    if (info.state !== "running") throw new HttpError(409, `Environment ${id} is ${info.state}; start it first`);
    return this.requireContainer(id);
  }

  /**
   * Run a command and stream frames. Output beyond the cap is dropped (the exit frame still arrives).
   * The command is wrapped in `timeout -s KILL` so runaway processes are killed inside the container.
   */
  async *exec(
    id: string,
    argv: string[],
    opts: { cwd?: string; timeoutSec?: number; env?: Record<string, string>; stdin?: string; signal?: AbortSignal } = {},
  ): AsyncGenerator<ExecFrame> {
    const container = await this.requireRunning(id);
    const cwd = wsPath(opts.cwd ?? ".");
    const timeoutSec = opts.timeoutSec ?? 600;
    const started = Date.now();
    const exec = await container.exec({
      Cmd: ["timeout", "-s", "KILL", String(timeoutSec), ...argv],
      WorkingDir: cwd,
      AttachStdout: true,
      AttachStderr: true,
      AttachStdin: opts.stdin !== undefined,
      Tty: false,
      Env: Object.entries(opts.env ?? {}).map(([k, v]) => `${k}=${v}`),
      User: this.cfg.containerUser,
    });
    const stream = (await exec.start({ hijack: true, stdin: opts.stdin !== undefined })) as Duplex;

    const queue: ExecFrame[] = [];
    let wake: (() => void) | null = null;
    let ended = false;
    let bytes = 0;
    let capped = false;
    const push = (f: ExecFrame) => {
      queue.push(f);
      wake?.();
    };
    const sink = (type: "stdout" | "stderr") => {
      const pt = new PassThrough();
      pt.on("data", (chunk: Buffer) => {
        if (capped) return;
        bytes += chunk.length;
        if (bytes > this.cfg.maxExecOutputBytes) {
          capped = true;
          push({ type: "stderr", data: `\n[relaydock] output truncated at ${this.cfg.maxExecOutputBytes} bytes\n` });
          return;
        }
        push({ type, data: chunk.toString("utf8") });
      });
      return pt;
    };
    this.docker.modem.demuxStream(stream, sink("stdout"), sink("stderr"));
    const finish = () => {
      ended = true;
      wake?.();
    };
    stream.on("end", finish);
    stream.on("close", finish);
    stream.on("error", (e) => {
      push({ type: "error", message: e.message });
      finish();
    });
    const onAbort = () => stream.destroy();
    opts.signal?.addEventListener("abort", onAbort);

    if (opts.stdin !== undefined) {
      stream.write(opts.stdin);
      stream.end();
    }

    try {
      while (true) {
        while (queue.length) yield queue.shift()!;
        if (ended) break;
        await new Promise<void>((r) => (wake = r));
        wake = null;
      }
      while (queue.length) yield queue.shift()!;
      const inspected = await exec.inspect();
      const code = inspected.ExitCode ?? null;
      yield { type: "exit", code, timedOut: code === 137 && Date.now() - started >= timeoutSec * 1000 - 500, durationMs: Date.now() - started };
    } finally {
      opts.signal?.removeEventListener("abort", onAbort);
      stream.destroy();
    }
  }

  /** Run to completion and collect output (for small internal helpers). */
  private async run(id: string, argv: string[], opts: { stdin?: string; timeoutSec?: number } = {}) {
    let stdout = "";
    let stderr = "";
    let code: number | null = null;
    for await (const f of this.exec(id, argv, opts)) {
      if (f.type === "stdout") stdout += f.data;
      else if (f.type === "stderr") stderr += f.data;
      else if (f.type === "exit") code = f.code;
      else if (f.type === "error") throw new HttpError(500, f.message);
    }
    return { stdout, stderr, code };
  }

  async readFile(id: string, path: string, maxBytes = 1_000_000): Promise<ReadFileResponse> {
    const abs = wsPath(path);
    // Paths are passed as argv, never interpolated into the shell script.
    const r = await this.run(id, ["sh", "-c", 'stat -c %s -- "$1" && head -c "$2" -- "$1"', "sh", abs, String(maxBytes)], {
      timeoutSec: 30,
    });
    if (r.code !== 0) throw new HttpError(404, r.stderr.trim() || `Cannot read ${path}`);
    const nl = r.stdout.indexOf("\n");
    const size = Number(r.stdout.slice(0, nl));
    return { path: abs, content: r.stdout.slice(nl + 1), truncated: size > maxBytes, size };
  }

  /** Size of a regular file in the workspace (404 for anything else). */
  async fileSize(id: string, path: string): Promise<{ path: string; size: number }> {
    const abs = wsPath(path);
    const r = await this.run(id, ["sh", "-c", '[ -f "$1" ] && stat -L -c %s -- "$1"', "sh", abs], { timeoutSec: 30 });
    const size = Number(r.stdout.trim());
    if (r.code !== 0 || !Number.isFinite(size)) throw new HttpError(404, `No file at ${path}`);
    return { path: abs, size };
  }

  /**
   * Streams bytes [start, start+length) of a workspace file into {@code out} (binary-safe, for videos and other
   * artifacts). Resolves when the bytes are written; stops when {@code signal} aborts.
   */
  async streamFile(id: string, path: string, start: number, length: number, out: Writable, signal?: AbortSignal): Promise<void> {
    const container = await this.requireRunning(id);
    const abs = wsPath(path);
    // Paths and numbers are argv, never interpolated into the script.
    const script = start > 0 ? 'tail -c +"$2" -- "$1" | head -c "$3"' : 'head -c "$3" -- "$1"';
    const exec = await container.exec({
      Cmd: ["timeout", "-s", "KILL", "3600", "sh", "-c", script, "sh", abs, String(start + 1), String(length)],
      WorkingDir: WORKSPACE_ROOT,
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      User: this.cfg.containerUser,
    });
    const stream = (await exec.start({ hijack: true, stdin: false })) as Duplex;
    const stdout = new PassThrough();
    stdout.pipe(out, { end: false });
    this.docker.modem.demuxStream(stream, stdout, new PassThrough().resume());
    const onAbort = () => stream.destroy();
    signal?.addEventListener("abort", onAbort);
    try {
      await new Promise<void>((resolve, reject) => {
        stream.on("end", resolve);
        stream.on("close", resolve);
        stream.on("error", reject);
      });
      await new Promise<void>((r) => (stdout.writableLength ? stdout.once("drain", () => r()) : r()));
    } finally {
      signal?.removeEventListener("abort", onAbort);
      stdout.unpipe(out);
      stream.destroy();
    }
  }

  async writeFile(id: string, path: string, content: string, createDirs = true) {
    const abs = wsPath(path);
    if (abs === WORKSPACE_ROOT) throw new HttpError(400, "Cannot write to the workspace root");
    const script = createDirs ? 'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"' : 'cat > "$1"';
    const r = await this.run(id, ["sh", "-c", script, "sh", abs], { stdin: content, timeoutSec: 60 });
    if (r.code !== 0) throw new HttpError(400, r.stderr.trim() || `Cannot write ${path}`);
    return { path: abs, bytes: Buffer.byteLength(content) };
  }

  /** Append a base64 chunk to a workspace file (uploads). The offset must equal the file's size, so retries can't corrupt it. */
  async appendFile(id: string, path: string, offset: number, data: string) {
    const abs = wsPath(path);
    if (abs === WORKSPACE_ROOT) throw new HttpError(400, "Cannot write to the workspace root");
    if (Buffer.byteLength(data) > 8_400_000) throw new HttpError(413, "Chunk larger than 6 MB");
    const script = [
      'mkdir -p -- "$(dirname -- "$1")" || exit 1',
      'if [ "$2" = 0 ]; then : > "$1" || exit 1; fi',
      'size=$(stat -c %s -- "$1" 2>/dev/null || echo -1)',
      'if [ "$size" != "$2" ]; then echo "offset $2 does not match size $size" >&2; cat >/dev/null; exit 3; fi',
      'base64 -d >> "$1" || exit 1',
      'stat -c %s -- "$1"',
    ].join("\n");
    const r = await this.run(id, ["sh", "-c", script, "sh", abs, String(offset)], { stdin: data, timeoutSec: 120 });
    if (r.code === 3) throw new HttpError(409, r.stderr.trim() || "Chunk out of order");
    if (r.code !== 0) throw new HttpError(400, r.stderr.trim() || `Cannot write ${path}`);
    return { path: abs, size: Number(r.stdout.trim().split("\n").pop()) };
  }

  async listFiles(id: string, path = ".", depth = 2): Promise<ListFilesResponse> {
    const abs = wsPath(path);
    const limit = 2000;
    const r = await this.run(
      id,
      [
        "sh",
        "-c",
        'find "$1" -mindepth 1 -maxdepth "$2" \\( -name .git -o -name node_modules \\) -prune -o -printf "%y\\t%s\\t%p\\n" | head -n "$3"',
        "sh",
        abs,
        String(depth),
        String(limit + 1),
      ],
      { timeoutSec: 30 },
    );
    if (r.code !== 0) throw new HttpError(404, r.stderr.trim() || `Cannot list ${path}`);
    const lines = r.stdout.split("\n").filter(Boolean);
    const typeMap: Record<string, "file" | "dir" | "link" | "other"> = { f: "file", d: "dir", l: "link" };
    return {
      path: abs,
      truncated: lines.length > limit,
      entries: lines.slice(0, limit).map((l) => {
        const [t, s, ...p] = l.split("\t");
        return { type: typeMap[t ?? ""] ?? "other", size: Number(s), path: posix.relative(abs, p.join("\t")) };
      }),
    };
  }

  cloneArgs(req: GitCloneRequest): { argv: string[]; env: Record<string, string> } {
    const repoName = posix.basename(new URL(req.url).pathname).replace(/\.git$/, "") || "repo";
    const dir = wsPath(req.dir ?? repoName);
    const argv = ["git", "clone", "--progress"];
    if (req.depth) argv.push("--depth", String(req.depth));
    if (req.branch) argv.push("--branch", req.branch);
    argv.push("--", req.url, dir);
    const env: Record<string, string> = { GIT_TERMINAL_PROMPT: "0" };
    if (req.token) {
      // Passed via GIT_CONFIG_* for this process only: never written to .git/config or the image.
      const origin = new URL(req.url).origin;
      env.GIT_CONFIG_COUNT = "1";
      env.GIT_CONFIG_KEY_0 = `http.${origin}/.extraheader`;
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${req.token}`).toString("base64")}`;
    }
    return { argv, env };
  }
}
