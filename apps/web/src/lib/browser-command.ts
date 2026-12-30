/**
 * Shell commands for agent-browser (github.com/vercel-labs/agent-browser), the browser RelayDock's assistant drives
 * inside a project environment. Pure, so it can be tested: every value the model supplies is single-quoted.
 */

export const BROWSER_ACTIONS = ["open", "snapshot", "click", "fill", "type", "press", "select", "scroll", "back", "read", "screenshot", "close"] as const;
export type BrowserAction = (typeof BROWSER_ACTIONS)[number];

export interface BrowserInput {
  action: BrowserAction;
  url?: string;
  ref?: string;
  text?: string;
  key?: string;
  direction?: "up" | "down";
}

/** Actions that change something on a website (typing, clicking, choosing): the user approves these. */
export const ACTING: ReadonlySet<BrowserAction> = new Set(["click", "fill", "type", "press", "select"]);

export const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const REF = /^@?e\d{1,5}$/;

/** "e12" or "@e12" → "@e12"; anything else is a CSS selector or text locator, passed quoted. */
function target(ref: string | undefined): string {
  if (!ref?.trim()) throw new Error("This action needs ref: an element ref from the last snapshot, such as e12.");
  const r = ref.trim();
  return REF.test(r) ? `@${r.replace(/^@/, "")}` : q(r);
}

/** The agent-browser command for one action, then a fresh snapshot of interactive elements after anything that can change the page. */
export function browserCommand(i: BrowserInput, session: string, shotPath?: string): string {
  if (!/^[a-z0-9-]{1,40}$/.test(session)) throw new Error("bad session");
  const ab = `agent-browser --session ${session}`;
  const snap = `${ab} snapshot -i -c`;
  switch (i.action) {
    case "open": {
      if (!i.url) throw new Error("open needs url.");
      return `${ab} open ${q(i.url)} && ${snap}`;
    }
    case "snapshot":
      return snap;
    case "click":
      return `${ab} click ${target(i.ref)} && ${ab} wait 800 && ${snap}`;
    case "fill":
      return `${ab} fill ${target(i.ref)} ${q(i.text ?? "")} && ${snap}`;
    case "type":
      return `${ab} type ${target(i.ref)} ${q(i.text ?? "")} && ${snap}`;
    case "press": {
      if (!i.key || !/^[A-Za-z0-9+]{1,30}$/.test(i.key)) throw new Error("press needs key, e.g. Enter, Tab, Escape, ArrowDown, Control+a.");
      return `${ab} press ${i.key} && ${ab} wait 800 && ${snap}`;
    }
    case "select":
      return `${ab} select ${target(i.ref)} ${q(i.text ?? "")} && ${snap}`;
    case "scroll":
      return `${ab} scroll ${i.direction === "up" ? "up" : "down"} 700 && ${snap}`;
    case "back":
      return `${ab} back && ${snap}`;
    case "read":
      return `${ab} get url && ${ab} get title && ${ab} get text body`;
    case "screenshot":
      if (!shotPath) throw new Error("no screenshot path");
      return `${ab} screenshot ${q(shotPath)}`;
    case "close":
      return `${ab} close`;
  }
}

/** A short description of an action for the approval card. */
export function describeBrowserAction(i: BrowserInput): string {
  const what = i.ref ? ` ${i.ref.replace(/^@?/, "@")}` : "";
  switch (i.action) {
    case "click": return `Click${what} in the browser`;
    case "fill": return `Type "${(i.text ?? "").slice(0, 60)}" into${what}`;
    case "type": return `Type "${(i.text ?? "").slice(0, 60)}" into${what}`;
    case "press": return `Press ${i.key} in the browser`;
    case "select": return `Choose "${(i.text ?? "").slice(0, 60)}" in${what}`;
    default: return `Browser: ${i.action}${i.url ? ` ${i.url}` : ""}`;
  }
}
