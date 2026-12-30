import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { actionScript, jobScript, parseStatus, serverApp } from "./server-apps";

const qd = serverApp("quantdinger")!;

/** Runs the real job script in a temp folder, with stand-in curl and docker that log what they were asked. */
function runJob(action: string, dir: string) {
  const bin = join(dir, "..", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "curl"), `#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && { shift; printf 'SECRET_KEY=\\nADMIN_USER=x\\nLIVE_TRADING_ENABLED=true\\nDB_PORT=127.0.0.1:5432\\n' > "$1"; }; shift; done\n`);
  writeFileSync(join(bin, "docker"), `#!/bin/sh\necho "docker $*" >> ${dir}/../docker.log\n`);
  writeFileSync(join(bin, "chown"), "#!/bin/sh\nexit 0\n");
  for (const f of ["curl", "docker", "chown"]) chmodSync(join(bin, f), 0o755);
  writeFileSync(join(dir, "job.sh"), jobScript({ ...qd, dir }));
  execFileSync("/bin/sh", [join(dir, "job.sh"), action], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  return readFileSync(join(dir, ".relaydock.log"), "utf8");
}

describe("QuantDinger on the server", () => {
  it("installs with secrets generated, live trading off and ports clear of RelayDock's", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "qd-")), "app");
    mkdirSync(dir);
    const log = runJob("install", dir);
    expect(log).toContain("== finished: exit 0");
    const env = readFileSync(join(dir, ".env"), "utf8");
    expect(env).toMatch(/^SECRET_KEY=[0-9a-f]{64}$/m);
    expect(env).toMatch(/^ADMIN_PASSWORD=[0-9a-f]{20}$/m);
    expect(env).toMatch(/^LIVE_TRADING_ENABLED=false$/m);
    expect(env).toMatch(/^AGENT_LIVE_TRADING_ENABLED=false$/m);
    expect(env).toMatch(/^DB_PORT=127.0.0.1:15432$/m);
    const docker = readFileSync(join(dir, "..", "docker.log"), "utf8");
    expect(docker).toContain("compose -p quantdinger -f docker-compose.yml pull");
    expect(docker).toContain("compose -p quantdinger -f docker-compose.yml up -d");
    // Installing again keeps the password (and the data's credentials).
    const pass = env.match(/^ADMIN_PASSWORD=(.*)$/m)![1];
    runJob("install", dir);
    expect(readFileSync(join(dir, ".env"), "utf8")).toContain(`ADMIN_PASSWORD=${pass}`);
  });

  it("switches off with docker compose stop, keeping its data", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "qd-")), "app");
    mkdirSync(dir);
    runJob("stop", dir);
    expect(readFileSync(join(dir, "..", "docker.log"), "utf8").trim()).toBe("docker compose -p quantdinger -f docker-compose.yml stop");
  });

  it("starts in the background and refuses to switch an app that isn't installed", () => {
    expect(actionScript(qd, "start")).toContain("NOTINSTALLED");
    expect(actionScript(qd, "install")).not.toContain("NOTINSTALLED");
    expect(actionScript(qd, "start")).toContain("systemd-run --unit=relaydock-app-quantdinger");
  });

  it("reads the status", () => {
    expect(parseStatus("quantdinger", "INSTALLED=1\nRUNNING=12\nTOTAL=20\nBUSY=\n---LOG---\n== finished: exit 0\n")).toEqual({
      id: "quantdinger", installed: true, running: 12, total: 20, busy: null, log: "== finished: exit 0",
    });
    expect(parseStatus("quantdinger", "INSTALLED=0\n").installed).toBe(false);
  });
});
