"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/client/api";
import { Badge, Button, Card, Empty, ErrorText, Field, Header, Input, Page } from "@/components/ui";

interface Project { id: string; name: string; envState: string; repoUrl: string | null }
interface Gateway { id: string; label: string }

function stateTone(s: string) {
  return s === "running" ? "green" : s === "error" ? "red" : s === "stopped" ? "amber" : "zinc";
}

const MOBILE_IMAGE = "relaydock/workspace-mobile:latest";
const STUDIO_IMAGE = "relaydock/workspace-studio:latest";
const IMAGES = [
  { value: "", label: "Web, scripts, APIs (standard)" },
  { value: MOBILE_IMAGE, label: "Phone apps — Android + iOS" },
  { value: STUDIO_IMAGE, label: "Video & marketing studio" },
];

export default function Projects() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [gateways, setGateways] = useState<Gateway[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [gatewayId, setGatewayId] = useState("");
  const [image, setImage] = useState("");
  const [memoryMb, setMemoryMb] = useState("4096");
  const [cpus, setCpus] = useState("2");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("new")) setCreating(true);
    api<{ projects: Project[] }>("/api/projects").then((r) => setProjects(r.projects));
    api<{ gateways: Gateway[] }>("/api/gateways").then((r) => {
      setGateways(r.gateways);
      setGatewayId(r.gateways[0]?.id ?? "");
    });
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ id: string; warning?: string }>("/api/projects", {
        body: { name, gatewayId, image: image || undefined, memoryMb: Number(memoryMb), cpus: Number(cpus) },
      });
      router.push(`/projects/${r.id}${r.warning ? `?warning=${encodeURIComponent(r.warning)}` : ""}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Page>
      <Header title="Projects" right={<Button variant="ghost" className="px-2" onClick={() => setCreating((c) => !c)}>{creating ? "Cancel" : "New"}</Button>} />
      {creating && (
        <Card className="m-3">
          {gateways.length === 0 ? (
            <p className="text-[14px] text-zinc-400">
              Connect your VPS Environment Gateway first in <Link href="/settings/servers" className="text-sky-400">Settings</Link>.
            </p>
          ) : (
            <form onSubmit={create} className="space-y-3">
              <Field label="Name"><Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="my-app" /></Field>
              <Field label="VPS gateway">
                <select className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3" value={gatewayId} onChange={(e) => setGatewayId(e.target.value)}>
                  {gateways.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                </select>
              </Field>
              <Field label="Kind of project" hint="Phone apps and the studio need their image on the server (deploy/hostinger/enable-mobile.sh or enable-studio.sh, or ask the technician).">
                <select
                  className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3"
                  value={IMAGES.some((i) => i.value === image) ? image : "custom"}
                  onChange={(e) => {
                    setImage(e.target.value === "custom" ? "relaydock/" : e.target.value);
                    if ((e.target.value === MOBILE_IMAGE || e.target.value === STUDIO_IMAGE) && Number(memoryMb) < 4096) setMemoryMb("4096");
                  }}
                >
                  {IMAGES.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
                  <option value="custom">Other image…</option>
                </select>
              </Field>
              {!IMAGES.some((i) => i.value === image) && (
                <Field label="Image" hint="Must be in the gateway's RD_ALLOWED_IMAGES.">
                  <Input value={image} onChange={(e) => setImage(e.target.value)} placeholder="relaydock/workspace:latest" autoCapitalize="off" />
                </Field>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label="CPUs"><Input inputMode="decimal" value={cpus} onChange={(e) => setCpus(e.target.value)} /></Field>
                <Field label="Memory (MB)"><Input inputMode="numeric" value={memoryMb} onChange={(e) => setMemoryMb(e.target.value)} /></Field>
              </div>
              <ErrorText>{err}</ErrorText>
              <Button type="submit" className="w-full" disabled={busy}>{busy ? "Creating environment…" : "Create project"}</Button>
            </form>
          )}
        </Card>
      )}
      {projects?.length === 0 && !creating && (
        <Empty title="No projects">Each project gets its own isolated Docker environment on your VPS.</Empty>
      )}
      <ul className="divide-y divide-white/5">
        {projects?.map((p) => (
          <li key={p.id}>
            <Link href={`/projects/${p.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-white/5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium">{p.name}</p>
                <p className="truncate text-[13px] text-zinc-500">{p.repoUrl ?? "No repository"}</p>
              </div>
              <Badge tone={stateTone(p.envState)}>{p.envState}</Badge>
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}
