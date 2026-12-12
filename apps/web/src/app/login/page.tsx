"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client/api";
import { Button, ErrorText, Field, Input } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "setup" | null>(null);
  const [allowSignup, setAllowSignup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ user: unknown; needsSetup: boolean; allowSignup: boolean }>("/api/auth/state").then((s) => {
      if (s.user) router.replace("/");
      setAllowSignup(s.allowSignup);
      setMode(s.needsSetup ? "setup" : "login");
    });
  }, [router]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api(mode === "setup" ? "/api/auth/setup" : "/api/auth/login", { body: { email, password } });
      router.replace("/");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!mode) return null;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 pt-[env(safe-area-inset-top)]">
      <div className="mb-8 text-center">
        <img src="/icons/icon-192.png" alt="" className="mx-auto mb-4 h-16 w-16 rounded-2xl" />
        <h1 className="text-2xl font-semibold">RelayDock</h1>
        <p className="mt-1 text-[14px] text-zinc-500">{mode === "setup" ? "Create the owner account" : "Sign in to your workspace"}</p>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" hint={mode === "setup" ? "At least 10 characters" : undefined}>
          <Input
            type="password"
            autoComplete={mode === "setup" ? "new-password" : "current-password"}
            required
            minLength={mode === "setup" ? 10 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ErrorText>{err}</ErrorText>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "…" : mode === "setup" ? "Create account" : "Sign in"}
        </Button>
        {mode === "login" && allowSignup && (
          <Button type="button" variant="ghost" className="w-full" onClick={() => setMode("setup")}>Create an account</Button>
        )}
      </form>
    </main>
  );
}
