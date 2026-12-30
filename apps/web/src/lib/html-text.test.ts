import { describe, expect, it } from "vitest";
import { htmlToText } from "./html-text";

describe("htmlToText", () => {
  it("keeps the title and readable text, drops scripts and tags", () => {
    const html = `<html><head><title>Opening hours</title><style>p{}</style></head><body><nav>Menu</nav>
      <h1>Sweet Spot &amp; Co</h1><script>alert(1)</script><p>Open 9&nbsp;am&ndash;6 pm</p><ul><li>Cakes</li><li>Bread</li></ul></body></html>`;
    const t = htmlToText(html);
    expect(t.startsWith("Opening hours\n\n")).toBe(true);
    expect(t).toContain("Sweet Spot & Co");
    expect(t).toContain("Open 9 am");
    expect(t).toContain("- Cakes");
    expect(t).not.toMatch(/alert|Menu|<|p\{\}/);
  });
});
