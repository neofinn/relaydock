import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { HOST_SHELL, IN_CWD } from "./host.js";

const run = (script: string, cwd: string, cmd: string) => {
  const r = spawnSync("/bin/sh", ["-c", script], { env: { PATH: process.env.PATH, RD_CWD: cwd, RD_CMD: cmd } });
  return { out: r.stdout.toString(), err: r.stderr.toString(), code: r.status };
};

describe("host command folder", () => {
  it("runs in the requested folder", () => {
    expect(run(IN_CWD, "/tmp", "pwd").out.trim()).toBe("/tmp");
  });

  it("falls back to / with a note when the folder doesn't exist", () => {
    const r = run(IN_CWD, "/opt/relaydock/deploy/hostinger-missing", "pwd; echo \"it's fine\"");
    expect(r.code).toBe(0);
    expect(r.err).toContain("doesn't exist on this server; running in /");
    expect(r.out).toBe("/\nit's fine\n");
  });

  it("keeps quoting intact inside the helper script (chroot branch, minus chroot)", () => {
    // Exercise the real HOST_SHELL text: make the nsenter probe fail and run the else-branch without chroot.
    const script = HOST_SHELL.replace("nsenter -t 1 -m -u -i -n -p -- true", "false").replace("exec chroot /host ", "exec ");
    const r = run(script, "/nope", "echo \"a'b\" && pwd");
    expect(r.out).toContain("a'b\n/");
    expect(r.err).toContain("/nope doesn't exist");
    // And the nsenter branch carries the same script.
    expect(HOST_SHELL.split("\n")[1]).toContain("--wd=/ -- /bin/sh -c 'cd \"$RD_CWD\"");
  });
});
