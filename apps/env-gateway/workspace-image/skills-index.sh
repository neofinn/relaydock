#!/bin/sh
# Print a markdown index of the skills under $1: one line per skill with its name and description.
dir="${1:-/opt/skills}"
echo "# Skills"
echo
echo "Read a skill with use_skill (or cat $dir/<name>/SKILL.md) before doing that kind of work."
echo
for f in "$dir"/*/SKILL.md; do
  name=$(basename "$(dirname "$f")")
  desc=$(awk '
    /^---/ { n++; if (n == 2) exit; next }
    n != 1 { next }
    grab && /^[ \t]/ { sub(/^[ \t]+/, ""); out = out " " $0; next }
    grab { exit }
    /^description:/ { sub(/^description:[ ]*/, ""); if ($0 ~ /^[>|][-+]?$/) grab = 1; else { out = $0; exit } }
    END { gsub(/^[ "\047]+|[ "\047]+$/, "", out); print out }' "$f")
  [ ${#desc} -gt 240 ] && desc="$(printf %s "$desc" | python3 -c 'import sys; print(sys.stdin.read()[:237] + "...")')"
  echo "- **$name**: $desc"
done
