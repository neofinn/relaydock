"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { Button, ErrorText } from "@/components/ui";
import { ItemRow, RowList, SectionHead, smallBtn } from "./Row";

interface Note { id: string; text: string; createdAt: string }

/** Notes the assistant keeps about you and reads in every chat; add your own or delete any. */
export function Memory() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => setNotes((await api<{ memories: Note[] }>("/api/memories")).memories), []);
  useEffect(() => void load().catch((e) => setErr((e as Error).message)), [load]);
  const run = async (f: () => Promise<unknown>) => {
    setErr(null);
    try {
      await f();
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <section className="space-y-2">
      <SectionHead title="Memory" />
      <p className="px-1 text-[12px] text-zinc-500">
        The assistant reads these notes in every chat, so it knows who you are and how you like to work. It adds notes when you tell it something
        lasting (or say &quot;remember…&quot;); you can add your own or delete any. Stored only on your server.
      </p>
      <ErrorText>{err}</ErrorText>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) void run(async () => { await api("/api/memories", { body: { text: draft } }); setDraft(""); });
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={500}
          placeholder="e.g. I run a bakery in Pune; keep answers short"
          aria-label="New note"
          className="min-h-11 flex-1 rounded-xl border border-white/10 bg-white/5 px-3 text-[16px]"
        />
        <Button type="submit" disabled={!draft.trim()}>Add</Button>
      </form>
      {notes && notes.length > 0 && (
        <RowList>
          {notes.map((n) => (
            <ItemRow key={n.id} title={<span className="whitespace-normal text-[14px]">{n.text}</span>} detail={`Saved ${new Date(n.createdAt).toLocaleDateString()}`}>
              <Button variant="subtle" className={`${smallBtn} text-red-300`} onClick={() => void run(() => api(`/api/memories/${n.id}`, { method: "DELETE" }))}>
                Forget
              </Button>
            </ItemRow>
          ))}
        </RowList>
      )}
      {notes?.length === 0 && <p className="px-1 text-[13px] text-zinc-500">Nothing yet.</p>}
    </section>
  );
}
