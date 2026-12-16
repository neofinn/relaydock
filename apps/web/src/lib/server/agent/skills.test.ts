import { describe, expect, it } from "vitest";
import { isStudioImage, skillPath } from "./skills";

describe("isStudioImage", () => {
  it("matches the studio image only", () => {
    expect(isStudioImage("relaydock/workspace-studio:latest")).toBe(true);
    expect(isStudioImage("workspace-studio")).toBe(true);
    expect(isStudioImage("relaydock/workspace:latest")).toBe(false);
    expect(isStudioImage("relaydock/workspace-studio-evil:latest")).toBe(false);
    expect(isStudioImage(null)).toBe(false);
  });
});

describe("skillPath", () => {
  it("gives the index, a skill, or a file in it", () => {
    expect(skillPath()).toBe("/opt/skills/INDEX.md");
    expect(skillPath("hyperframes")).toBe("/opt/skills/hyperframes/SKILL.md");
    expect(skillPath("reanimate", "references/capture.md")).toBe("/opt/skills/reanimate/references/capture.md");
    expect(skillPath("reanimate", "./references/a b.md")).toBe("/opt/skills/reanimate/references/a b.md");
  });
  it.each([
    ["../etc", undefined],
    ["a/b", undefined],
    ["x'; rm -rf /", undefined],
    ["hyperframes", "../../etc/passwd.md"],
    ["hyperframes", "scripts/run.sh"],
    ["hyperframes", "refs/x'$(id).md"],
    ["hyperframes", "refs//x.md"],
  ])("refuses %s %s", (name, file) => {
    expect(() => skillPath(name, file)).toThrow();
  });
});
