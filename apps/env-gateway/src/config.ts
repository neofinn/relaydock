export interface GatewayConfig {
  port: number;
  host: string;
  secret: string;
  defaultImage: string;
  allowedImages: string[];
  runtime: string | undefined;
  maxEnvironments: number;
  defaultCpus: number;
  defaultMemoryMb: number;
  pidsLimit: number;
  containerUser: string;
  maxExecOutputBytes: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const secret = env.RD_GATEWAY_SECRET ?? "";
  if (secret.length < 32) {
    throw new Error("RD_GATEWAY_SECRET must be set to at least 32 characters (generate with: openssl rand -hex 32)");
  }
  const defaultImage = env.RD_DEFAULT_IMAGE ?? "relaydock/workspace:latest";
  return {
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? "127.0.0.1",
    secret,
    defaultImage,
    allowedImages: (env.RD_ALLOWED_IMAGES ?? defaultImage)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    runtime: env.RD_RUNTIME || undefined,
    maxEnvironments: Number(env.RD_MAX_ENVIRONMENTS ?? 20),
    defaultCpus: Number(env.RD_DEFAULT_CPUS ?? 2),
    defaultMemoryMb: Number(env.RD_DEFAULT_MEMORY_MB ?? 4096),
    pidsLimit: Number(env.RD_PIDS_LIMIT ?? 1024),
    containerUser: env.RD_CONTAINER_USER ?? "1000:1000",
    maxExecOutputBytes: Number(env.RD_MAX_EXEC_OUTPUT_BYTES ?? 10 * 1024 * 1024),
  };
}

/** Allowlist match: exact, or prefix match when the pattern ends with `*`. */
export function imageAllowed(image: string, patterns: string[]): boolean {
  return patterns.some((p) => (p.endsWith("*") ? image.startsWith(p.slice(0, -1)) : image === p));
}
