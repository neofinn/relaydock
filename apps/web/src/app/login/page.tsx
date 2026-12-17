"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { api } from "@/lib/client/api";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { inPhoneApp, phoneAppStartUrl, takeAppHandoff } from "@/lib/client/app-shell";

function Login() {
  const router = useRouter();
  const invite = useSearchParams().get("invite");
  const [inviteValid, setInviteValid] = useState<boolean | null>(null);
  const [mode, setMode] = useState<"login" | "setup" | null>(null);
  const [allowSignup, setAllowSignup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phoneApp, setPhoneApp] = useState(false);
  const handoff = useRef<ReturnType<typeof takeAppHandoff>>(null);

  useEffect(() => {
    setPhoneApp(inPhoneApp());
    handoff.current = takeAppHandoff() ?? handoff.current;
    api<{ user: unknown; needsSetup: boolean; allowSignup: boolean; inviteValid: boolean | null }>(
      `/api/auth/state${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`,
    ).then((s) => {
      setAllowSignup(s.allowSignup);
      setInviteValid(s.inviteValid);
      const h = handoff.current;
      handoff.current = null;
      // From the phone app: the owner account on a server it just set up, or a sign-in. Signed in already: done.
      const m = s.needsSetup || s.inviteValid || (h?.mode === "setup" && s.allowSignup) ? "setup" : "login";
      if (s.user && !h) return router.replace("/");
      setMode(m);
      if (h) {
        setEmail(h.email);
        setPassword(h.password);
        void signIn(m, h.email, h.password, !!s.inviteValid);
      }
    });
  }, [router, invite]);

  async function signIn(m: "login" | "setup", email: string, password: string, withInvite = !!inviteValid) {
    setBusy(true);
    setErr(null);
    try {
      await api(m === "setup" ? "/api/auth/setup" : "/api/auth/login", { body: { email, password, ...(m === "setup" && withInvite && invite ? { invite } : {}) } });
      router.replace("/");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mode) void signIn(mode, email, password);
  }

  if (!mode) return null;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 pt-[env(safe-area-inset-top)]">
      <div className="mb-8 text-center">
        <img src="/icons/icon-192.png" alt="" className="mx-auto mb-4 h-16 w-16 rounded-2xl" />
        <h1 className="text-2xl font-semibold">RelayDock</h1>
        <p className="mt-1 text-[14px] text-zinc-500">{mode === "setup" ? (inviteValid ? "You're invited: create your account" : "Create the owner account") : "Sign in to your workspace"}</p>
      </div>
      {invite && inviteValid === false && (
        <p className="mb-4 rounded-xl bg-amber-500/10 p-3 text-[13px] text-amber-200">This invite link is used up or has expired. Ask for a new one, or sign in if you already have an account.</p>
      )}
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
        {phoneApp && (
          <Button type="button" variant="ghost" className="w-full" onClick={() => window.location.assign(phoneAppStartUrl())}>Use a different server</Button>
        )}
      </form>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}
