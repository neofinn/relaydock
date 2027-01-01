import "server-only";

function bool(v: string | undefined, d = false) {
  if (v === undefined || v === "") return d;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
}

export const env = {
  get databaseUrl() {
    const v = process.env.DATABASE_URL;
    if (!v) throw new Error("DATABASE_URL is not set");
    return v;
  },
  get masterKey() {
    const v = process.env.RELAYDOCK_MASTER_KEY;
    if (!v) throw new Error("RELAYDOCK_MASTER_KEY is not set (openssl rand -base64 32)");
    return v;
  },
  get appUrl() {
    return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  },
  get allowSignup() {
    return bool(process.env.RELAYDOCK_ALLOW_SIGNUP);
  },
  get allowPrivateUrls() {
    return bool(process.env.RELAYDOCK_ALLOW_PRIVATE_URLS);
  },
  /** Hostnames that may resolve to private addresses (e.g. the gateway container "env-gateway"). */
  get trustedHosts() {
    return (process.env.RELAYDOCK_TRUSTED_HOSTS ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
  },
  /** Gateway that ships with the deployment (e.g. http://env-gateway:8787); given to the owner account on setup. */
  get defaultGateway() {
    const url = process.env.RELAYDOCK_DEFAULT_GATEWAY_URL;
    const secret = process.env.RELAYDOCK_DEFAULT_GATEWAY_SECRET;
    return url && secret ? { url, secret } : undefined;
  },
  /** Shared with deploy/hostinger/technician.sh, which reports server problems to POST /api/technician/report. */
  get technicianToken() {
    const v = process.env.RELAYDOCK_TECHNICIAN_TOKEN ?? "";
    return v.length >= 32 ? v : undefined;
  },
  /** The team bot (apps/team-bot), on the private network; the secret is shared with it. */
  get teamBot() {
    const url = process.env.RELAYDOCK_TEAMBOT_URL;
    const secret = process.env.RD_TEAMBOT_SECRET ?? "";
    return secret.length >= 32 ? { url: (url || "http://team-bot:8000").replace(/\/$/, ""), secret } : undefined;
  },
  /** The OpenClaw agent bundled with RelayDock calls /api/openclaw/v1 with this key to think with the owner's model. */
  get openclaw() {
    const secret = process.env.RD_OPENCLAW_SECRET ?? "";
    return secret.length >= 32 ? { secret } : undefined;
  },
  get githubClientId() {
    return process.env.GITHUB_CLIENT_ID || undefined;
  },
  get githubClientSecret() {
    return process.env.GITHUB_CLIENT_SECRET || undefined;
  },
  get secureCookies() {
    return this.appUrl.startsWith("https://");
  },
};
