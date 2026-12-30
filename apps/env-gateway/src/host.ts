import type Docker from "dockerode";
import { PassThrough } from "node:stream";
import type { ExecFrame, HostExecRequest, HostUploadRequest, HostUploadResponse } from "@relaydock/shared";
import type { GatewayConfig } from "./config.js";
import { HttpError } from "./docker.js";

export const HOST_EXEC_LABEL = "dev.relaydock.hostexec";

/**
 * Runs on the host, in RD_CWD. When that folder doesn't exist there (a remembered or default folder from another
 * install), it says so and runs in / instead of failing every command.
 */
export const IN_CWD = 'cd "$RD_CWD" 2>/dev/null || { echo "[relaydock] $RD_CWD doesn\'t exist on this server; running in /" >&2; cd /; }; eval "$RD_CMD"';

/** Runs inside the helper: enter the host's namespaces, or chroot into its filesystem when that isn't allowed. */
export const HOST_SHELL = [
  'if nsenter -t 1 -m -u -i -n -p -- true 2>/dev/null; then',
  `  exec nsenter -t 1 -m -u -i -n -p --wd=/ -- /bin/sh -c '${IN_CWD.replace(/'/g, "'\\''")}'`,
  "else",
  `  exec chroot /host /bin/sh -c '${IN_CWD.replace(/'/g, "'\\''")}'`,
  "fi",
].join("\n");

/**
 * Run a command on the host itself (root, host namespaces) for the server technician.
 *
 * The gateway already holds the Docker socket, which is root-equivalent on the host; this turns that into an
 * explicit, signed, opt-in API (RD_HOST_EXEC=1) instead of a hidden capability. Each call starts a short-lived
 * privileged helper container in the host's PID namespace and uses nsenter to join PID 1's mount, UTS, IPC,
 * network and PID namespaces, so the command sees the real host: its files, systemd, Docker, network.
 * Where PID 1's namespaces can't be opened (some nested/sandboxed Docker hosts), it falls back to chroot into the
 * host's root filesystem (bind-mounted at /host) with the host's network and PID namespaces.
 * The helper is removed when the command ends, times out or the caller disconnects.
 */
export async function* hostExec(
  docker: Docker,
  cfg: GatewayConfig,
  req: HostExecRequest,
  signal?: AbortSignal,
): AsyncGenerator<ExecFrame> {
  if (!cfg.hostExec) throw new HttpError(403, "Host commands are disabled on this gateway (set RD_HOST_EXEC=1)");
  const timeoutSec = req.timeoutSec ?? 300;
  const started = Date.now();
  const container = await docker.createContainer({
    Image: cfg.hostExecImage,
    Entrypoint: [],
    Cmd: ["/bin/sh", "-c", HOST_SHELL],
    Env: [
      "HOME=/root",
      "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      "LANG=C.UTF-8",
      `RD_CMD=${req.command}`,
      `RD_CWD=${req.cwd ?? "/root"}`,
    ],
    Labels: { [HOST_EXEC_LABEL]: "1" },
    AttachStdout: true,
    AttachStderr: true,
    Tty: false,
    HostConfig: { Privileged: true, PidMode: "host", NetworkMode: "host", Binds: ["/:/host"], AutoRemove: false },
  });

  const queue: ExecFrame[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  let bytes = 0;
  let capped = false;
  let timedOut = false;
  const push = (f: ExecFrame) => {
    queue.push(f);
    wake?.();
  };
  const sink = (type: "stdout" | "stderr") => {
    const pt = new PassThrough();
    pt.on("data", (chunk: Buffer) => {
      if (capped) return;
      bytes += chunk.length;
      if (bytes > cfg.maxExecOutputBytes) {
        capped = true;
        push({ type: "stderr", data: `\n[relaydock] output truncated at ${cfg.maxExecOutputBytes} bytes\n` });
        return;
      }
      push({ type, data: chunk.toString("utf8") });
    });
    return pt;
  };
  const kill = () => container.kill().catch(() => {});
  const timer = setTimeout(() => {
    timedOut = true;
    void kill();
  }, timeoutSec * 1000);
  signal?.addEventListener("abort", kill);

  try {
    const stream = await container.attach({ stream: true, stdout: true, stderr: true });
    docker.modem.demuxStream(stream, sink("stdout"), sink("stderr"));
    const done = new Promise<void>((resolve) => {
      stream.on("end", resolve);
      stream.on("close", resolve);
      stream.on("error", (e: Error) => {
        push({ type: "error", message: e.message });
        resolve();
      });
    });
    await container.start();
    const waited = container.wait().then((r: { StatusCode?: number }) => r.StatusCode ?? null).catch(() => null);
    void Promise.all([done, waited]).then(() => {
      ended = true;
      wake?.();
    });
    while (true) {
      while (queue.length) yield queue.shift()!;
      if (ended) break;
      await new Promise<void>((r) => (wake = r));
      wake = null;
    }
    while (queue.length) yield queue.shift()!;
    const code = await waited;
    yield { type: "exit", code, timedOut, durationMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", kill);
    await container.remove({ force: true }).catch(() => {});
  }
}

/**
 * Append one chunk of an upload to <uploadsDir>/<uploadId>/<name> on the host, through a short-lived helper container
 * with only that directory mounted (no privileges, no network). Offset 0 starts the file; any other offset must equal
 * the file's current size, so a retried or out-of-order chunk can't corrupt it.
 */
export async function hostUpload(docker: Docker, cfg: GatewayConfig, req: HostUploadRequest): Promise<HostUploadResponse> {
  if (!cfg.hostExec) throw new HttpError(403, "Uploads to the server are disabled on this gateway (set RD_HOST_EXEC=1)");
  const data = Buffer.from(req.data, "base64");
  if (data.length > 6 * 1024 * 1024) throw new HttpError(413, "Chunk larger than 6 MB");
  const script = [
    'set -e; mkdir -p "/up/$RD_ID"; f="/up/$RD_ID/$RD_NAME"',
    'if [ "$RD_OFFSET" = 0 ]; then : > "$f"; fi',
    'size=$(stat -c %s "$f" 2>/dev/null || echo -1)',
    'if [ "$size" != "$RD_OFFSET" ]; then echo "offset $RD_OFFSET does not match size $size" >&2; cat >/dev/null; exit 3; fi',
    'cat >> "$f"; stat -c %s "$f"',
  ].join("\n");
  const container = await docker.createContainer({
    Image: cfg.hostExecImage,
    Entrypoint: [],
    Cmd: ["/bin/sh", "-c", script],
    Env: [`RD_ID=${req.uploadId}`, `RD_NAME=${req.name}`, `RD_OFFSET=${req.offset}`],
    User: "0:0",
    Labels: { [HOST_EXEC_LABEL]: "1" },
    OpenStdin: true,
    StdinOnce: true,
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
    Tty: false,
    HostConfig: { NetworkMode: "none", Binds: [`${cfg.uploadsDir}:/up`], CapDrop: ["ALL"], CapAdd: ["CHOWN", "DAC_OVERRIDE", "FOWNER"], AutoRemove: false },
  });
  try {
    const stream = await container.attach({ stream: true, hijack: true, stdin: true, stdout: true, stderr: true });
    let stdout = "";
    let stderr = "";
    const out = new PassThrough().on("data", (c: Buffer) => (stdout += c.toString("utf8")));
    const err = new PassThrough().on("data", (c: Buffer) => (stderr += c.toString("utf8")));
    docker.modem.demuxStream(stream, out, err);
    const ended = new Promise<void>((resolve) => {
      stream.on("end", resolve);
      stream.on("close", resolve);
      stream.on("error", () => resolve());
    });
    await container.start();
    stream.end(data);
    const { StatusCode } = (await container.wait()) as { StatusCode: number };
    await Promise.race([ended, new Promise((r) => setTimeout(r, 2000))]);
    if (StatusCode === 3) throw new HttpError(409, stderr.trim() || "Chunk out of order");
    if (StatusCode !== 0) throw new HttpError(500, stderr.trim() || `Upload failed (exit ${StatusCode})`);
    return { path: `${cfg.uploadsDir}/${req.uploadId}/${req.name}`, size: Number(stdout.trim().split("\n").pop()) };
  } finally {
    await container.remove({ force: true }).catch(() => {});
  }
}
