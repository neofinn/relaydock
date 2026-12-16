import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { authHeaders, knownFor, parseLlms, parseSpec, specInfo, specLinks } from "./api-discovery";

const spec = (extra: object) => JSON.stringify({ openapi: "3.1.0", info: { title: "Acme API", description: "Things" }, paths: {}, ...extra });

describe("api discovery", () => {
  it("recognises well-known APIs by host or key prefix", () => {
    expect(knownFor(new URL("https://dashboard.scalemax.pro/docs"))?.name).toBe("ScaleMax");
    expect(knownFor(new URL("https://hpanel.hostinger.com"))?.name).toBe("Hostinger");
    expect(knownFor(null, "xn_abc")?.name).toBe("XiteNodes");
    expect(knownFor(null, "sk-ant-api03-x")?.name).toBe("Anthropic");
    expect(knownFor(new URL("https://example.com"))).toBeNull();
  });

  it("reads base URL, auth and model-gateway shape from a spec", () => {
    const s = parseSpec(
      spec({
        servers: [{ url: "/v2" }],
        components: { securitySchemes: { k: { type: "apiKey", in: "header", name: "X-Acme-Key" } } },
        paths: { "/v1/chat/completions": { post: {} }, "/me": { get: {} }, "/items/{id}": { get: {} } },
      }),
    )!;
    const i = specInfo(s, "https://docs.acme.dev/openapi.json");
    expect(i.baseUrl).toBe("https://docs.acme.dev/v2");
    expect(i).toMatchObject({ authType: "header", authName: "X-Acme-Key", title: "Acme API", endpoints: 3, probe: "/me" });
    expect(i.model).toEqual({ kind: "openai_compatible", baseUrl: "https://docs.acme.dev/v2/v1" });
  });

  it("handles bearer, query and Swagger 2 specs", () => {
    expect(specInfo(parseSpec(spec({ components: { securitySchemes: { b: { type: "http", scheme: "bearer" } } } }))!, "https://x.dev/").authType).toBe("bearer");
    expect(specInfo(parseSpec(spec({ components: { securitySchemes: { q: { type: "apiKey", in: "query", name: "token" } } } }))!, "https://x.dev/")).toMatchObject({ authType: "query", authName: "token" });
    const s2 = parseSpec(JSON.stringify({ swagger: "2.0", host: "api.x.dev", basePath: "/v1", paths: { "/v1/messages": { post: {} } } }))!;
    expect(specInfo(s2, "https://x.dev/swagger.json")).toMatchObject({ baseUrl: "https://api.x.dev/v1", model: { kind: "anthropic", baseUrl: "https://api.x.dev/v1" } });
    expect(parseSpec("<html>")).toBeNull();
    expect(parseSpec('{"hello":1}')).toBeNull();
  });

  it("finds spec links in docs pages", () => {
    const html = `<script id="api-reference" data-url="/api/v1/openapi"></script><a href="https://x.dev/swagger.json">spec</a><link href="/style.css">`;
    expect(specLinks(html, "https://panel.x.dev/docs")).toEqual(["https://panel.x.dev/api/v1/openapi", "https://x.dev/swagger.json"]);
  });

  it("reads llms.txt", () => {
    const l = parseLlms("# ScaleMax\n\n> AI gateway\n\nOpenAI-compatible base URL: https://api.scalemax.pro/v1\n- [Spec](https://docs.scalemax.pro/openapi.json)", "https://docs.scalemax.pro/llms.txt");
    expect(l).toEqual({ base: "https://api.scalemax.pro/v1", spec: "https://docs.scalemax.pro/openapi.json", title: "ScaleMax", summary: "AI gateway" });
  });

  it("builds auth headers", () => {
    expect(authHeaders("bearer", "k", null, null).headers).toEqual({ authorization: "Bearer k" });
    expect(authHeaders("header", "k", "X-API-Key", null).headers).toEqual({ "X-API-Key": "k" });
    expect(authHeaders("query", "k", "api_key", null).query).toEqual(["api_key", "k"]);
  });
});
