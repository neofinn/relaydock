"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { Button, ErrorText } from "@/components/ui";
import { SecretForm } from "@/components/SecretForm";
import { ItemRow, RowList, SectionHead, smallBtn } from "./Row";

interface Secret { id: string; name: string; note: string; hint: string; createdAt: string }

/** Keys and passwords saved for the assistant: names only; values never come back to the phone. */
export function Secrets() {
  const [secrets, setSecrets] = useState<Secret[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => setSecrets((await api<{ secrets: Secret[] }>("/api/secrets")).secrets), []);
  useEffect(() => void load().catch((e) => setErr((e as Error).message)), [load]);

  return (
    <section className="space-y-2">
      <SectionHead title="Keys & secrets" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Add"}</Button>} />
      <p className="px-1 text-[12px] text-zinc-500">
        Encrypted on your server. Commands the assistant runs in your projects get each one as an environment variable ($NAME); the AI only sees the names. A key you paste in a chat is saved here automatically.
      </p>
      <ErrorText>{err}</ErrorText>
      {adding && <SecretForm onSaved={() => { setAdding(false); void load(); }} />}
      {secrets && secrets.length > 0 && (
        <RowList>
          {secrets.map((s) => (
            <ItemRow key={s.id} title={<span className="font-mono text-[14px]">${s.name}</span>} detail={`${s.hint} · ${s.note || "saved " + new Date(s.createdAt).toLocaleDateString()}`}>
              <SecretForm initial={{ name: s.name }} lockName submitLabel="Replace value" onSaved={() => void load()} />
              <Button
                variant="subtle"
                className={`${smallBtn} text-red-300`}
                onClick={async () => {
                  setErr(null);
                  try {
                    await api(`/api/secrets/${s.id}`, { method: "DELETE" });
                    await load();
                  } catch (e) {
                    setErr((e as Error).message);
                  }
                }}
              >
                Delete
              </Button>
            </ItemRow>
          ))}
        </RowList>
      )}
      {secrets?.length === 0 && !adding && <p className="px-1 text-[13px] text-zinc-500">No secrets yet.</p>}
    </section>
  );
}
