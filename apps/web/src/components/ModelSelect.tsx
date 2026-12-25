"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client/api";
import { isChatModel } from "@/lib/models";
import { cx } from "./ui";

export interface ProviderInfo {
  id: string;
  kind: string;
  label: string;
  model: string;
  isDefault: boolean;
  keyHint?: string | null;
  models?: string[];
}

/** A provider and one of its models. `model` null means the provider's default model. */
export interface ModelChoice {
  providerId: string;
  model: string | null;
}

const SEP = "\u0001";

/** The user's providers with every model each offers (lists not fetched yet are asked for in the background). */
export function useProviderModels() {
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const load = useCallback(async () => {
    const r = await api<{ providers: ProviderInfo[] }>("/api/providers");
    setProviders(r.providers);
    // Providers whose model list we haven't got yet: ask their APIs, one by one, without holding up the picker.
    for (const p of r.providers.filter((x) => !x.models?.length)) {
      api<{ models: string[] }>(`/api/providers/${p.id}/models`)
        .then((m) => setProviders((list) => list?.map((x) => (x.id === p.id ? { ...x, models: m.models } : x)) ?? list))
        .catch(() => {});
    }
  }, []);
  useEffect(() => {
    load().catch(() => setProviders([]));
  }, [load]);
  return { providers, reload: load };
}

/** The provider's name without the model part of its label ("ScaleMax · fable-5.2" → "ScaleMax"). */
function nameOf(p: ProviderInfo) {
  return p.label.split(" · ")[0] || p.label;
}

/** Group titles: the provider's name, plus its kind and key when two providers share a name. */
function groupTitles(providers: ProviderInfo[]) {
  const count = new Map<string, number>();
  for (const p of providers) count.set(nameOf(p), (count.get(nameOf(p)) ?? 0) + 1);
  return new Map(
    providers.map((p) => {
      const n = nameOf(p);
      if ((count.get(n) ?? 0) < 2) return [p.id, n];
      return [p.id, `${n} · ${p.kind === "anthropic" ? "Anthropic" : "OpenAI"}${p.keyHint ? ` · key ${p.keyHint}` : ""}`];
    }),
  );
}

/**
 * A tap-to-change model picker: every model of every connected API, grouped by API. Shows the current model's name;
 * the native list opens on tap (works the same on iPhone, Android and desktop).
 */
export function ModelSelect({
  providers,
  value,
  onChange,
  disabled,
  className,
  placeholder = "Pick a model",
}: {
  providers: ProviderInfo[];
  value: ModelChoice | null;
  onChange: (c: ModelChoice) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}) {
  const titles = useMemo(() => groupTitles(providers), [providers]);
  const current = value ? providers.find((p) => p.id === value.providerId) : undefined;
  const currentModel = current ? value?.model || current.model : null;
  const selected = current && currentModel ? `${current.id}${SEP}${currentModel}` : "";
  return (
    <label className={cx("relative inline-flex min-w-0 max-w-full items-center gap-1", className)}>
      <span className="truncate">{currentModel ?? placeholder}</span>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0"><path d="M6 9l6 6 6-6" /></svg>
      <select
        aria-label="Model"
        disabled={disabled || !providers.length}
        value={selected}
        onChange={(e) => {
          const [providerId, ...rest] = e.target.value.split(SEP);
          const model = rest.join(SEP);
          const p = providers.find((x) => x.id === providerId);
          if (p) onChange({ providerId: p.id, model: model === p.model ? null : model });
        }}
        className="absolute inset-0 w-full opacity-0"
      >
        {!selected && <option value="">{placeholder}</option>}
        {providers.map((p) => {
          // Chat models only, but keep a non-chat model this chat already uses visible so the picker shows it.
          const chat = (p.models ?? []).filter((m) => isChatModel(m) || (current?.id === p.id && m === currentModel));
          const models = chat.length ? (chat.includes(p.model) ? chat : [p.model, ...chat]) : [p.model];
          // The default model first, then the rest A–Z.
          const sorted = [p.model, ...models.filter((m) => m !== p.model).sort((a, b) => a.localeCompare(b))];
          return (
            <optgroup key={p.id} label={titles.get(p.id)}>
              {sorted.map((m) => (
                <option key={m} value={`${p.id}${SEP}${m}`}>
                  {m}
                  {m === p.model ? " (default)" : ""}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
    </label>
  );
}
