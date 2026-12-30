import { describe, expect, it } from "vitest";
import { ACTING, browserCommand, describeBrowserAction } from "./browser-command";

describe("browserCommand", () => {
  it("opens a page and returns its interactive elements", () => {
    expect(browserCommand({ action: "open", url: "https://example.com" }, "rd-abc")).toBe(
      "agent-browser --session rd-abc open 'https://example.com' && agent-browser --session rd-abc snapshot -i -c",
    );
  });
  it("clicks refs with or without @, and quotes selectors", () => {
    expect(browserCommand({ action: "click", ref: "e12" }, "s")).toContain("click @e12 &&");
    expect(browserCommand({ action: "click", ref: "@e3" }, "s")).toContain("click @e3 &&");
    expect(browserCommand({ action: "click", ref: "button.buy" }, "s")).toContain("click 'button.buy' &&");
  });
  it("quotes typed text so it can't break out of the command", () => {
    const cmd = browserCommand({ action: "fill", ref: "e1", text: "x'; rm -rf / #" }, "s");
    expect(cmd).toContain(`fill @e1 'x'\\''; rm -rf / #' &&`);
  });
  it("refuses odd keys and sessions, and actions without what they need", () => {
    expect(() => browserCommand({ action: "press", key: "Enter; reboot" }, "s")).toThrow(/press needs key/);
    expect(() => browserCommand({ action: "snapshot" }, "bad session")).toThrow();
    expect(() => browserCommand({ action: "click" }, "s")).toThrow(/needs ref/);
    expect(() => browserCommand({ action: "open" }, "s")).toThrow(/needs url/);
  });
  it("marks clicking and typing as acting on the site", () => {
    expect(ACTING.has("click") && ACTING.has("fill") && !ACTING.has("open") && !ACTING.has("screenshot")).toBe(true);
    expect(describeBrowserAction({ action: "fill", ref: "e4", text: "hello" })).toBe('Type "hello" into @e4');
  });
});
