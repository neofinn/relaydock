/** Studio image detection and safe paths for skills baked into it under /opt/skills. */

export function isStudioImage(image: string | null | undefined): boolean {
  return !!image && /(^|\/)workspace-studio(:|$)/.test(image);
}

/** Paths inside /opt/skills the use_skill tool may read: a skill name, then an optional file inside it. */
export function skillPath(name?: string, file?: string): string {
  if (!name) return "/opt/skills/INDEX.md";
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name)) throw new Error(`Bad skill name: ${name}`);
  const rel = (file ?? "SKILL.md").replace(/^\.?\/+/, "");
  if (!rel || rel.split("/").some((p) => p === ".." || p === "") || !/^[\w./ -]+$/.test(rel) || !/\.(md|txt|json|ya?ml)$/i.test(rel))
    throw new Error(`Bad file path: ${file}`);
  return `/opt/skills/${name}/${rel}`;
}
