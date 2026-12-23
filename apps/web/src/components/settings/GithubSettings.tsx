"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { Button, Card, ErrorText, Field, Input } from "@/components/ui";
import { SectionHead } from "./Row";

interface Github { connected: boolean; login: string | null; method: string | null; oauthAvailable: boolean }

export function GithubSettings() {
  const [github, setGithub] = useState<Github | null>(null);
  const [pat, setPat] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => setGithub(await api<Github>("/api/github")), []);
  useEffect(() => {
    void load().catch((e) => setErr((e as Error).message));
    const q = new URLSearchParams(window.location.search).get("github");
    if (q) setMsg(q === "connected" ? "GitHub connected" : `GitHub: ${q.replace(/_/g, " ")}`);
  }, [load]);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setErr(null);
    try {
      await fn();
      if (ok) setMsg(ok);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <section className="space-y-2">
      <SectionHead title="GitHub" />
      <ErrorText>{err}</ErrorText>
      <Card className="space-y-3">
        {github?.connected ? (
          <div className="flex items-center gap-2">
            <p className="flex-1">Connected as <span className="font-medium">@{github.login}</span> <span className="text-[12px] text-zinc-500">({github.method})</span></p>
            <Button variant="subtle" className="min-h-9 text-[13px] text-red-300" onClick={() => void run(() => api("/api/github", { method: "DELETE" }))}>Disconnect</Button>
          </div>
        ) : (
          <>
            {github?.oauthAvailable && <a href="/api/github/oauth/start" className="flex min-h-11 items-center justify-center rounded-xl bg-white text-[15px] font-medium text-black">Connect with GitHub</a>}
            <form onSubmit={(e) => { e.preventDefault(); void run(() => api("/api/github", { body: { token: pat } }), "Connected").then(() => setPat("")); }} className="space-y-2">
              <Field label="Personal access token" hint="Fine-grained token with Contents and Pull requests read/write on the repos you want to use.">
                <Input type="password" value={pat} onChange={(e) => setPat(e.target.value)} autoComplete="off" />
              </Field>
              <Button type="submit" variant="subtle" className="w-full" disabled={pat.length < 10}>Save token</Button>
            </form>
          </>
        )}
        {msg && <p className="text-[12px] text-zinc-400">{msg}</p>}
      </Card>
    </section>
  );
}
