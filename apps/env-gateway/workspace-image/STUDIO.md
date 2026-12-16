# Video & marketing studio

This environment has the tools for making videos and doing marketing research:

| Tool | What it does | Run it |
|---|---|---|
| HyperFrames | Videos written as HTML, rendered to MP4 by Chromium | `hyperframes init`, `hyperframes check --json`, `hyperframes render --output out.mp4` |
| reanimate | Clones an animation (site URL, screen recording, gif, Lottie) frame by frame into code | `bun /opt/skills/reanimate/scripts/<script>.ts` (see its SKILL.md) |
| Marketing skills (53) | Playbooks: reverse-engineer a competitor's growth, copywriting, SEO, ads, launch, pricing... | read the skill, then follow it |
| Agent Reach | Read-only reading of the web, YouTube transcripts, GitHub, Reddit, V2EX, Bilibili... | `agent-reach read <url>`, `agent-reach channels`, `agent-reach <channel> <action>` |
| ffmpeg, Chromium | Cutting, transcoding, screenshots | `ffmpeg`, Playwright with `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers` |

Skills live in `/opt/skills/<name>/SKILL.md`; `/opt/skills/INDEX.md` lists them. Read the skill before
starting that kind of work, and follow it. Its scripts are next to it (`/opt/skills/<name>/scripts`).

Rules for this environment:

- Telemetry is off (`HYPERFRAMES_NO_TELEMETRY=1`, `DO_NOT_TRACK=1`). Keep it off. Don't sign in to HeyGen
  or any cloud renderer, and don't upload the user's footage anywhere, unless the user asks for it.
- Agent Reach is read-only. Don't set up its login channels (they copy browser cookies) unless the user
  asks and gives them in the environment themselves. Never ask for passwords.
- Work in `/workspace`; put renders in `/workspace/renders/`.
- Mark every guess as **inference**, and keep it apart from what you saw.

## Workflow: AI video editor (HyperFrames + reanimate)

Build in this order, and finish each step before the next:

1. **Engine.** Take one real recording (A-roll) and cut it into a 1080p review MP4: transcribe it, cut the
   silences and retakes, burn in captions. No cloud render.
2. **B-roll.** Use reanimate to turn motion you like (a site, a clip) into reusable HyperFrames blocks.
3. **Timeline editor** (optional). A localhost app with A-roll, B-roll, caption and music tracks, trims that
   snap to words, and one edit file (JSON) that the renderer reads.
4. **Growth system.** For each project, log the decisions and notes in `/workspace/lessons/log.md`. Turn
   repeated notes into lessons with proof (which project, which frame or number). A lesson becomes a rule
   only after the user approves it.

## Workflow: marketing agent (reverse-engineer-marketing + Agent Reach)

1. Run the `reverse-engineer-marketing` skill on the company: its `playbook.md` gives the dated log of
   the company's moves.
2. Use Agent Reach for its public footprint: posts, comments, Reddit threads, reviews, YouTube transcripts.
3. Merge both into one timeline. Keep a play only when the company's moves and the audience's reaction
   agree. Mark inference and gaps.
4. Rank the plays by what the user's company can ship this month with its budget, channels and team
   (ask for those if you don't know them).
5. Finish with the top three plays, each with the insight, dated proof, and a build task you can start
   today.
