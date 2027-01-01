/** How hard a model thinks: picked per chat, sent with each turn. "" means the model connection's own setting. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export const EFFORT_LABEL: Record<Effort, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

export function isEffort(v: unknown): v is Effort {
  return typeof v === "string" && (EFFORTS as readonly string[]).includes(v);
}

/** A chat's effort on top of the provider's saved options. */
export function withEffort(options: Record<string, unknown> | null | undefined, effort: string | null | undefined) {
  return isEffort(effort) ? { ...(options ?? {}), effort } : { ...(options ?? {}) };
}

/** OpenAI-style APIs take low / medium / high: the two top levels map to high. */
export function openaiReasoningEffort(effort: unknown): "low" | "medium" | "high" | undefined {
  if (!isEffort(effort)) return undefined;
  return effort === "low" || effort === "medium" ? effort : "high";
}

/** "model?effort=high" (the team bot's model reference) → the model and the effort. */
export function splitEffort(ref: string | null | undefined): { ref: string; effort: Effort | null } {
  const s = ref ?? "";
  const i = s.indexOf("?effort=");
  if (i < 0) return { ref: s, effort: null };
  const e = s.slice(i + "?effort=".length);
  return { ref: s.slice(0, i), effort: isEffort(e) ? e : null };
}
