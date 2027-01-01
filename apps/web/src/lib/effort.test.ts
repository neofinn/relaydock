import { describe, expect, it } from "vitest";
import { openaiReasoningEffort, splitEffort, withEffort } from "./effort";

describe("chat effort", () => {
  it("overrides the connection's saved effort only when one is picked", () => {
    expect(withEffort({ effort: "high", maxTokens: 64000 }, "low")).toEqual({ effort: "low", maxTokens: 64000 });
    expect(withEffort({ effort: "high" }, null)).toEqual({ effort: "high" });
    expect(withEffort(null, "bogus")).toEqual({});
  });
  it("maps to OpenAI's three levels", () => {
    expect(openaiReasoningEffort("medium")).toBe("medium");
    expect(openaiReasoningEffort("max")).toBe("high");
    expect(openaiReasoningEffort(undefined)).toBeUndefined();
  });
  it("reads the team bot's model reference", () => {
    expect(splitEffort("abc/gpt-5?effort=high")).toEqual({ ref: "abc/gpt-5", effort: "high" });
    expect(splitEffort("?effort=max")).toEqual({ ref: "", effort: "max" });
    expect(splitEffort("abc/gpt-5")).toEqual({ ref: "abc/gpt-5", effort: null });
    expect(splitEffort("x?effort=nope")).toEqual({ ref: "x", effort: null });
  });
});
