/**
 * Optional apps the owner can install on their server and switch on or off from Settings → Servers. Each runs as a
 * Docker Compose stack in its own folder; the scripts are fixed (nothing the user types goes into them) and run on
 * the host as background jobs, so a long image download survives the request.
 */

export type ServerAppAction = "install" | "start" | "stop";

export interface ServerApp {
  id: string;
  name: string;
  description: string;
  /** Folder on the server. */
  dir: string;
  /** Roughly how much memory it needs while on. */
  memory: string;
  /** Port the web interface listens on (Docker bridge address), for the Caddy route. */
  webPort: number;
  /** Shell lines run in `dir` for each action; `$DC` is the compose command, `setenv KEY VALUE` edits .env. */
  steps: Record<ServerAppAction, string>;
  /** Where the user finds the login. */
  login: string;
}

const QUANTDINGER_RAW = "https://raw.githubusercontent.com/OpenByteInc/QuantDinger/main";

export const SERVER_APPS: ServerApp[] = [
  {
    id: "quantdinger",
    name: "QuantDinger",
    description: "Open-source quant trading platform: AI research, Python strategies, backtests and paper trading. Installed with live trading off.",
    dir: "/opt/quantdinger",
    memory: "about 4 GB",
    webPort: 18888,
    login: "Username quantdinger. Read the password in the Terminal: grep ADMIN_PASSWORD /opt/quantdinger/.env",
    steps: {
      install: [
        `curl -fsSL ${QUANTDINGER_RAW}/docker-compose.ghcr.yml -o docker-compose.yml || exit 1`,
        "if [ ! -f .env ]; then",
        `  curl -fsSL ${QUANTDINGER_RAW}/.env.example -o .env || exit 1`,
        '  setenv SECRET_KEY "$(rnd)"',
        "  setenv ADMIN_USER quantdinger",
        '  setenv ADMIN_PASSWORD "$(rnd | cut -c1-20)"',
        '  setenv POSTGRES_PASSWORD "$(rnd | cut -c1-24)"',
        "fi",
        // Paper trading only until the owner picks a broker and turns live trading on themselves.
        "setenv LIVE_TRADING_ENABLED false",
        "setenv AGENT_LIVE_TRADING_ENABLED false",
        // Ports clear of RelayDock's own (Postgres 5432, Redis 6379...); the web UI on the Docker bridge for Caddy.
        "BR=$(ip -4 addr show docker0 2>/dev/null | awk '/inet /{split($2,a,\"/\");print a[1]; exit}')",
        'setenv FRONTEND_HOST "${BR:-127.0.0.1}"',
        "setenv FRONTEND_PORT 18888",
        'setenv MOBILE_HOST "${BR:-127.0.0.1}"',
        "setenv MOBILE_PORT 18889",
        "setenv BACKEND_PORT 127.0.0.1:15000",
        "setenv DB_PORT 127.0.0.1:15432",
        "setenv REDIS_BIND 127.0.0.1:16379",
        "setenv KAFKA_PORT 127.0.0.1:29192",
        // The backend (user 10001) saves its settings into .env.
        "chown 10001:10001 .env && chmod 600 .env",
        "$DC pull && $DC up -d",
      ].join("\n"),
      start: "$DC up -d",
      // Stopping keeps the containers, settings and data; it only frees the memory.
      stop: "$DC stop",
    },
  },
];

export function serverApp(id: string): ServerApp | undefined {
  return SERVER_APPS.find((a) => a.id === id);
}

const unit = (app: ServerApp) => `relaydock-app-${app.id}`;

/** The background job: one script file in the app's folder, given the action as its argument. */
export function jobScript(app: ServerApp): string {
  return [
    "#!/bin/sh",
    'ACTION="$1"',
    `cd ${app.dir} || exit 1`,
    "exec > .relaydock.log 2>&1",
    'echo "== $ACTION started $(date -u)"',
    'echo "$ACTION" > .relaydock-busy',
    "trap 'rm -f .relaydock-busy' EXIT",
    `setenv() { touch .env; if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\\n' "$1" "$2" >> .env; fi; }`,
    "rnd() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \\n'; }",
    `DC="docker compose -p ${app.id} -f docker-compose.yml"`,
    "run() {",
    '  case "$ACTION" in',
    ...(Object.keys(app.steps) as ServerAppAction[]).map((a) => `  ${a})\n${app.steps[a]}\n  ;;`),
    '  *) echo "unknown action"; return 2 ;;',
    "  esac",
    "}",
    "run",
    'echo "== finished: exit $?"',
  ].join("\n");
}

/** Starts an action in the background. Prints STARTED, ALREADY (another action is running) or NOTINSTALLED. */
export function actionScript(app: ServerApp, action: ServerAppAction): string {
  const job = jobScript(app);
  return [
    `mkdir -p ${app.dir} && cd ${app.dir} || exit 1`,
    action === "install" ? "" : "[ -f docker-compose.yml ] || { echo NOTINSTALLED; exit 0; }",
    "if [ -f .relaydock-busy ] && { systemctl is-active -q " + unit(app) + " 2>/dev/null || docker ps -q --filter name=^" + unit(app) + "$ | grep -q .; }; then echo ALREADY; exit 0; fi",
    "cat > .relaydock-job.sh <<'RDJOB'",
    job,
    "RDJOB",
    "if command -v systemd-run >/dev/null 2>&1 && [ -d /run/systemd/system ]; then",
    `  systemd-run --unit=${unit(app)} --collect --quiet /bin/sh ${app.dir}/.relaydock-job.sh ${action} && echo STARTED`,
    "else",
    `  docker run -d --rm --name ${unit(app)} --privileged --pid=host --net=host -v /:/host relaydock/env-gateway:latest chroot /host /bin/sh ${app.dir}/.relaydock-job.sh ${action} >/dev/null && echo STARTED`,
    "fi",
  ]
    .filter(Boolean)
    .join("\n");
}

export interface ServerAppStatus {
  id: string;
  installed: boolean;
  running: number;
  total: number;
  busy: string | null;
  log: string;
}

/** Prints the app's state as KEY=value lines, then the end of the last job's log. */
export function statusScript(app: ServerApp): string {
  return [
    `cd ${app.dir} 2>/dev/null || { echo INSTALLED=0; exit 0; }`,
    "[ -f docker-compose.yml ] && echo INSTALLED=1 || echo INSTALLED=0",
    `echo RUNNING=$(docker ps -q --filter label=com.docker.compose.project=${app.id} 2>/dev/null | wc -l)`,
    `echo TOTAL=$(docker ps -aq --filter label=com.docker.compose.project=${app.id} 2>/dev/null | wc -l)`,
    `if [ -f .relaydock-busy ] && { systemctl is-active -q ${unit(app)} 2>/dev/null || docker ps -q --filter name=^${unit(app)}$ | grep -q .; }; then echo BUSY=$(cat .relaydock-busy); else echo BUSY=; fi`,
    "echo ---LOG---",
    "tail -n 15 .relaydock.log 2>/dev/null",
  ].join("\n");
}

export function parseStatus(id: string, out: string): ServerAppStatus {
  const [head = "", log = ""] = out.split("---LOG---");
  const get = (k: string) => head.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1]?.trim() ?? "";
  return {
    id,
    installed: get("INSTALLED") === "1",
    running: Number(get("RUNNING")) || 0,
    total: Number(get("TOTAL")) || 0,
    busy: get("BUSY") || null,
    log: log.trim(),
  };
}
