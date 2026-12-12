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
