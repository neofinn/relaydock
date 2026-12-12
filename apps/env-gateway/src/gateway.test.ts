import { describe, expect, it, beforeAll, afterAll } from "vitest";
import Docker from "dockerode";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { sign, SIGNATURE_HEADERS, type ExecFrame } from "@relaydock/shared";
import { imageAllowed, loadConfig } from "./config.js";
import { NonceCache } from "./auth.js";
import { EnvironmentManager } from "./docker.js";
import { createGatewayServer } from "./server.js";

describe("config", () => {
  it("matches image allowlist", () => {
    expect(imageAllowed("relaydock/workspace:latest", ["relaydock/workspace:latest"])).toBe(true);
    expect(imageAllowed("node:22", ["node:*"])).toBe(true);
    expect(imageAllowed("evil/node:22", ["node:*"])).toBe(false);
  });
  it("requires a long secret", () => {
    expect(() => loadConfig({ RD_GATEWAY_SECRET: "short" })).toThrow();
  });
});

describe("NonceCache", () => {
  it("blocks replays", () => {
    const c = new NonceCache();
    expect(c.use("n1")).toBe(true);
    expect(c.use("n1")).toBe(false);
  });
});

// Integration test against a real Docker daemon. Opt in with RD_DOCKER_TESTS=1.
const dockerTests = process.env.RD_DOCKER_TESTS === "1";
describe.skipIf(!dockerTests)("gateway + docker (integration)", () => {
  const secret = randomBytes(32).toString("hex");
  const image = process.env.RD_TEST_IMAGE ?? "relaydock/workspace:latest";
  const cfg = loadConfig({ RD_GATEWAY_SECRET: secret, RD_DEFAULT_IMAGE: image, RD_DEFAULT_MEMORY_MB: "512" });
  const envId = `test-${randomBytes(4).toString("hex")}`;
  const server = createGatewayServer(cfg, new EnvironmentManager(new Docker(), cfg), { info() {}, error: console.error } as never);
  let base = "";

  async function call(method: string, path: string, body?: unknown) {
    const raw = body === undefined ? "" : JSON.stringify(body);
    const ts = String(Date.now());
    const nonce = randomBytes(12).toString("hex");
    return fetch(base + path, {
      method,
      body: raw || undefined,
      headers: {
        "content-type": "application/json",
        [SIGNATURE_HEADERS.timestamp]: ts,
        [SIGNATURE_HEADERS.nonce]: nonce,
        [SIGNATURE_HEADERS.signature]: sign(secret, ts, nonce, method, path, raw),
      },
    });
  }
  async function frames(res: Response): Promise<ExecFrame[]> {
    return (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
  }

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await call("DELETE", `/v1/environments/${envId}`);
    server.close();
  });

  it("rejects unsigned requests", async () => {
    const r = await fetch(`${base}/v1/environments`);
    expect(r.status).toBe(401);
  });

  it("creates, execs, writes/reads files, and destroys", async () => {
    const created = await call("POST", "/v1/environments", { id: envId });
    expect(created.status).toBe(201);
    expect((await created.json()).state).toBe("running");

    const ex = await frames(await call("POST", `/v1/environments/${envId}/exec`, { command: "echo hi; echo err >&2; id -u; exit 3" }));
    expect(ex.filter((f) => f.type === "stdout").map((f) => (f as { data: string }).data).join("")).toContain("hi");
    expect(ex.at(-1)).toMatchObject({ type: "exit", code: 3 });

    const w = await call("POST", `/v1/environments/${envId}/files/write`, { path: "src/hello.txt", content: "héllo\nworld" });
    expect(w.status).toBe(200);
    const rd = await (await call("POST", `/v1/environments/${envId}/files/read`, { path: "src/hello.txt" })).json();
    expect(rd.content).toBe("héllo\nworld");

    const ls = await (await call("POST", `/v1/environments/${envId}/files/list`, { path: "." })).json();
    expect(ls.entries.map((e: { path: string }) => e.path)).toContain("src/hello.txt");

    const esc = await call("POST", `/v1/environments/${envId}/files/read`, { path: "../etc/passwd" });
    expect(esc.status).toBe(400);

    const to = await frames(await call("POST", `/v1/environments/${envId}/exec`, { command: "sleep 30", timeoutSec: 1 }));
    expect(to.at(-1)).toMatchObject({ type: "exit", timedOut: true });

    const del = await call("DELETE", `/v1/environments/${envId}`);
    expect(del.status).toBe(200);
    expect((await (await call("GET", `/v1/environments/${envId}`)).json()).state).toBe("missing");
  }, 120_000);
});
