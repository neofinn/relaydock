"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { Button, ErrorText, Field } from "./ui";

interface Provider { id: string; label: string; model: string; isDefault: boolean }
interface Project { id: string; name: string; envState: string }

export function NewChatSheet({ onClose, onCreated, projectId }: { onClose: () => void; onCreated: (id: string) => void; projectId?: string }) {
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [providerId, setProviderId] = useState("");
  const [project, setProject] = useState(projectId ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ providers: Provider[] }>("/api/providers").then((r) => {
      setProviders(r.providers);
      setProviderId((r.providers.find((p) => p.isDefault) ?? r.providers[0])?.id ?? "");
    });
    api<{ projects: Project[] }>("/api/projects").then((r) => setProjects(r.projects));
  }, []);

  async function create() {
    setBusy(true);
    try {
      const r = await api<{ id: string }>("/api/threads", { body: { providerConfigId: providerId || null, projectId: project || null } });
      onCreated(r.id);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  const select = "min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-[16px]";
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={onClose}>
      <div className="w-full rounded-t-3xl bg-zinc-900 p-5 pb-[calc(env(safe-area-inset-bottom)+20px)]" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" />
        <h2 className="mb-4 text-lg font-semibold">New chat</h2>
        {providers?.length === 0 ? (
          <p className="text-[14px] text-zinc-400">
            No model provider yet. <Link className="text-sky-400" href="/settings">Add one in Settings</Link>.
          </p>
        ) : (
          <div className="space-y-4">
            <Field label="Model">
              <select className={select} value={providerId} onChange={(e) => setProviderId(e.target.value)}>
                {providers?.map((p) => <option key={p.id} value={p.id}>{p.label} · {p.model}</option>)}
              </select>
            </Field>
            <Field label="Project environment" hint="Gives the assistant files, commands and git in an isolated container.">
              <select className={select} value={project} onChange={(e) => setProject(e.target.value)}>
                <option value="">No project (chat only)</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.envState})</option>)}
              </select>
            </Field>
            <ErrorText>{err}</ErrorText>
            <Button className="w-full" disabled={busy || !providerId} onClick={create}>Start chat</Button>
          </div>
        )}
      </div>
    </div>
  );
}
