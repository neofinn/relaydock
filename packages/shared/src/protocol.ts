import { z } from "zod";

/**
 * Wire protocol between the RelayDock API gateway (Next.js server) and the
 * Docker Environment Gateway running on the user's VPS.
 */

export const ENV_ID_RE = /^[a-z0-9][a-z0-9-]{2,62}$/;

export const CreateEnvironmentRequest = z.object({
  /** Stable id chosen by the API gateway (usually derived from the project id). */
  id: z.string().regex(ENV_ID_RE),
  image: z.string().min(1).max(200).optional(),
  cpus: z.number().min(0.1).max(64).optional(),
  memoryMb: z.number().int().min(128).max(262144).optional(),
  diskHint: z.string().max(32).optional(),
  labels: z.record(z.string(), z.string().max(200)).optional(),
});
export type CreateEnvironmentRequest = z.infer<typeof CreateEnvironmentRequest>;

export const EnvironmentState = z.enum(["creating", "running", "stopped", "missing", "error"]);
export type EnvironmentState = z.infer<typeof EnvironmentState>;

export const EnvironmentInfo = z.object({
  id: z.string(),
  state: EnvironmentState,
  image: z.string(),
  containerId: z.string().nullable(),
  createdAt: z.string().nullable(),
  cpus: z.number().nullable(),
  memoryMb: z.number().nullable(),
});
export type EnvironmentInfo = z.infer<typeof EnvironmentInfo>;

export const ExecRequest = z.object({
  command: z.string().min(1).max(20000),
  cwd: z.string().max(1024).optional(),
  timeoutSec: z.number().int().min(1).max(3600).optional(),
  /** Extra env vars for this exec only (never persisted in the container). */
  env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]*$/), z.string().max(8192)).optional(),
});
export type ExecRequest = z.infer<typeof ExecRequest>;

/** Exec output is streamed as newline-delimited JSON of these frames. */
export const ExecFrame = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stdout"), data: z.string() }),
  z.object({ type: z.literal("stderr"), data: z.string() }),
  z.object({ type: z.literal("exit"), code: z.number().nullable(), timedOut: z.boolean(), durationMs: z.number() }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type ExecFrame = z.infer<typeof ExecFrame>;

export const ReadFileRequest = z.object({
  path: z.string().min(1).max(4096),
  maxBytes: z.number().int().min(1).max(5_000_000).optional(),
});
export const ReadFileResponse = z.object({
  path: z.string(),
  content: z.string(),
  truncated: z.boolean(),
  size: z.number(),
});
export type ReadFileResponse = z.infer<typeof ReadFileResponse>;

export const WriteFileRequest = z.object({
  path: z.string().min(1).max(4096),
  content: z.string().max(10_000_000),
  createDirs: z.boolean().optional(),
});

/**
 * One chunk of a file uploaded into the workspace (a photo, video or zip attached in a project chat). Chunks come in
 * order: offset 0 starts the file, any later offset must equal its current size.
 */
export const AppendFileRequest = z.object({
  path: z.string().min(1).max(4096),
  offset: z.number().int().min(0),
  /** The chunk, base64 (at most 6 MB of data). */
  data: z.string().max(8_400_000),
});
export type AppendFileRequest = z.infer<typeof AppendFileRequest>;

export const ListFilesRequest = z.object({
  path: z.string().max(4096).default("."),
  depth: z.number().int().min(1).max(6).optional(),
});
export const ListFilesResponse = z.object({
  path: z.string(),
  entries: z.array(z.object({ path: z.string(), type: z.enum(["file", "dir", "link", "other"]), size: z.number() })),
  truncated: z.boolean(),
});
export type ListFilesResponse = z.infer<typeof ListFilesResponse>;

export const GitCloneRequest = z.object({
  url: z
    .string()
    .url()
    .refine((u) => u.startsWith("https://"), "Only https:// clone URLs are allowed"),
  dir: z.string().max(255).optional(),
  branch: z.string().max(255).regex(/^[\w./-]+$/).optional(),
  depth: z.number().int().min(1).max(100000).optional(),
  /** Short-lived token used only for this clone; injected as an HTTP header, never written to .git/config. */
  token: z.string().max(4096).optional(),
});
export type GitCloneRequest = z.infer<typeof GitCloneRequest>;

export const ErrorResponse = z.object({ error: z.string() });

/**
 * Run a command on the gateway's host (the VPS itself), as root, for the server technician.
 * Only served when the gateway runs with RD_HOST_EXEC=1.
 */
export const HostExecRequest = z.object({
  command: z.string().min(1).max(20000),
  /** Absolute working directory on the host; defaults to /root. */
  cwd: z.string().max(1024).regex(/^\//, "cwd must be an absolute path").optional(),
  timeoutSec: z.number().int().min(1).max(3600).optional(),
});
export type HostExecRequest = z.infer<typeof HostExecRequest>;

/**
 * One chunk of a file uploaded to the host for the server technician (videos, zipped repos...). Chunks are sent in
 * order; offset 0 starts the file, later offsets must equal its current size. Files land in the gateway's uploads
 * directory as <uploadId>/<name>.
 */
export const HostUploadRequest = z.object({
  uploadId: z.string().regex(/^[a-z0-9-]{8,64}$/, "bad upload id"),
  name: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^/\\\0]+$/, "file name without slashes")
    .refine((n) => n !== "." && n !== "..", "bad file name"),
  offset: z.number().int().min(0),
  /** The chunk, base64 (at most 6 MB of data). */
  data: z.string().max(8_400_000),
});
export type HostUploadRequest = z.infer<typeof HostUploadRequest>;
export const HostUploadResponse = z.object({ path: z.string(), size: z.number() });
export type HostUploadResponse = z.infer<typeof HostUploadResponse>;

export const HostInfo = z.object({ hostExec: z.boolean() });
export type HostInfo = z.infer<typeof HostInfo>;
