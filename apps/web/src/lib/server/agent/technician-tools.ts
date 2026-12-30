import "server-only";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db";
import type { GatewayClient } from "../gateway-client";
import { clip, zodTool, type ToolSpec } from "./tools";
import { NOTES_LIMIT } from "@/lib/technician";

const SERVER_SKILLS = "/var/lib/relaydock/skills";
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

async function hostOutput(gateway: GatewayClient, command: string, signal: AbortSignal, timeoutSec = 60) {
  let out = "";
  let code: number | null = null;
  for await (const f of gateway.hostExec({ command, timeoutSec }, signal)) {
    if (f.type === "stdout" || f.type === "stderr") out += f.data;
    else if (f.type === "exit") code = f.code;
    else if (f.type === "error") throw new Error(f.message);
  }
  return { out, code };
}

/**
 * The technician's own tools: its notebook for this server (in every run, so it doesn't rediscover the server each
 * time), and the skills library (skills it installed on the server, plus the ones in every workspace image).
 */
export function technicianTools(opts: { userId: string; gatewayId: string; gateway: GatewayClient | null }): ToolSpec[] {
  const tools: ToolSpec[] = [
    zodTool({
      name: "update_notes",
      description:
        `Rewrite your notebook for this server (at most ${NOTES_LIMIT} characters; it replaces the old one, so keep what still holds). ` +
        "It is shown to you at the start of every run. Keep facts that save time next time: where things are (repos, compose files, " +
        "apps and their ports and domains), the exact commands that worked for routine jobs (pushing code, deploying, restarting, " +
        "renewing certificates), which skills to use for what, and problems with their fixes. Short lines, no secrets or keys.",
      schema: z.object({ notes: z.string().max(NOTES_LIMIT) }),
      classify: () => ({ risk: "read" }),
      run: async (i) => {
        await db
          .update(schema.gateways)
          .set({ technicianNotes: i.notes.trim() })
          .where(and(eq(schema.gateways.id, opts.gatewayId), eq(schema.gateways.userId, opts.userId)));
        return { content: `Notebook saved (${i.notes.trim().length}/${NOTES_LIMIT} characters).` };
      },
    }),
  ];
  const gateway = opts.gateway;
  if (gateway)
    tools.push(
      zodTool({
        name: "server_skill",
        description:
          "The skills library: tested playbooks with scripts. Without name: the list of skills installed on this server (by you, " +
          `in ${SERVER_SKILLS}) and in the workspace image. With name: that skill's SKILL.md and its files. Load the matching skill ` +
          "before that kind of work and follow it instead of working it out from scratch.",
        schema: z.object({ name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/, "a skill name from the list").optional() }),
        classify: () => ({ risk: "read" }),
        run: async (i, ctx) => {
          if (!i.name) {
            const { out } = await hostOutput(
              gateway,
              `cat ${SERVER_SKILLS}/INDEX.md 2>/dev/null || echo '(no skills installed on this server yet)'; echo; ` +
                "docker run --rm --entrypoint cat relaydock/workspace:latest /opt/skills/INDEX.md 2>/dev/null | sed '1s/.*/# Skills in the workspace image (read-only)/'",
              ctx.signal,
            );
            return { content: clip(out.trim(), 30_000) };
          }
          const dir = `${SERVER_SKILLS}/${i.name}`;
          const { out, code } = await hostOutput(
            gateway,
            `if [ -f ${q(dir)}/SKILL.md ]; then echo "Skill ${i.name} (in ${dir}; its scripts run from there)"; echo; cat ${q(dir)}/SKILL.md; ` +
              `echo; echo "Files:"; (cd ${q(dir)} && find . -type f -not -path '*/.git/*' | head -60); ` +
              `else docker run --rm --entrypoint sh relaydock/workspace:latest -c ${q(`test -f /opt/skills/${i.name}/SKILL.md || exit 3; echo "Skill ${i.name} (in the workspace image at /opt/skills/${i.name}: read with docker run --rm --entrypoint cat relaydock/workspace:latest <path>)"; echo; cat /opt/skills/${i.name}/SKILL.md; echo; echo Files:; cd /opt/skills/${i.name} && find . -type f | head -60`)}; fi`,
            ctx.signal,
          );
          if (code === 3) return { content: `No skill named ${i.name}. Call server_skill without a name for the list.`, isError: true };
          return { content: clip(out.trim(), 30_000), isError: code !== 0 };
        },
      }),
    );
  return tools;
}
