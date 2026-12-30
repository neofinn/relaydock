import { describe, expect, it } from "vitest";
import { withSources } from "../history";

describe("withSources", () => {
  it("joins cited text and lists each source once", () => {
    const blocks = [
      { type: "server_tool_use", name: "web_search" },
      { type: "text", text: "Pune's best bakery is " },
      { type: "text", text: "Sweet Spot", citations: [{ url: "https://a.example/x", title: "Top [10] bakeries" }] },
      { type: "text", text: ", open daily.", citations: [{ url: "https://a.example/x", title: "Top [10] bakeries" }, { url: "https://b.example/" }] },
    ];
    expect(withSources(blocks)).toBe(
      "Pune's best bakery is Sweet Spot, open daily.\n\n**Sources**\n- [Top 10 bakeries](https://a.example/x)\n- [b.example](https://b.example/)",
    );
  });
  it("leaves uncited replies alone", () => {
    expect(withSources([{ type: "text", text: "Hi" }, { type: "text", text: "there" }])).toBe("Hi\n\nthere");
  });
});
