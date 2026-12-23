"use client";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/client/api";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { SECRET_NAME_RE } from "@/lib/secret-scan";

/**
 * Save a key, token or password, encrypted, under an environment-variable name. The value goes straight to the server
 * and never into the chat or to the model.
 */
export function SecretForm({
  initial,
  lockName,
  reason,
  where,
  submitLabel = "Save secret",
  onSaved,
}: {
  initial?: { name?: string; value?: string; note?: string };
  lockName?: boolean;
  reason?: string;
  where?: string;
  submitLabel?: string;
  onSaved: (name: string) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [value, setValue] = useState(initial?.value ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const cleanName = name.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!SECRET_NAME_RE.test(cleanName)) return setErr("Name: letters, digits and _ only, e.g. STRIPE_SECRET_KEY");
    setBusy(true);
    try {
      await api("/api/secrets", { body: { name: cleanName, value, note: note || undefined } });
      setValue("");
      setDone(`Saved as $${cleanName}`);
      onSaved(cleanName);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      {reason && <p className="text-[13px] text-zinc-300">{reason}</p>}
      {where && <p className="text-[12px] text-zinc-500">Where to find it: {where}</p>}
      {!lockName && (
        <Field label="Name" hint="How commands use it, e.g. $STRIPE_SECRET_KEY">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="STRIPE_SECRET_KEY" autoCapitalize="characters" autoCorrect="off" spellCheck={false} required />
        </Field>
      )}
      <Field label={lockName ? `Value for $${cleanName}` : "Value"} hint="Encrypted on your server. The AI never sees it.">
        <Input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" required />
      </Field>
      {!lockName && (
        <Field label="Note (optional)">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Live key for the shop" />
        </Field>
      )}
      <ErrorText>{err}</ErrorText>
      {done && !value && <p className="text-[13px] text-emerald-300">✓ {done}</p>}
      <Button type="submit" className="w-full" disabled={busy || !value}>
        {busy ? "Saving…" : submitLabel}
      </Button>
    </form>
  );
}
