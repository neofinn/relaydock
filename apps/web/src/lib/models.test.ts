import { describe, expect, it } from "vitest";
import { isChatModel } from "./models";

describe("isChatModel", () => {
  it("keeps chat models", () => {
    for (const m of ["claude-opus-4-1", "gpt-5", "grok-4", "gemini-2.5-pro", "deepseek-chat", "llama-3.3-70b"]) expect(isChatModel(m)).toBe(true);
  });
  it("drops image, video, speech and embedding models", () => {
    for (const m of ["grok-imagine-video-1.5", "grok-2-image", "gpt-image-1", "dall-e-3", "sora-2", "veo-3.1", "imagen-4", "text-embedding-3-large", "tts-1", "whisper-1", "gpt-4o-transcribe", "gpt-realtime", "omni-moderation-latest", "kling-v2"])
      expect(isChatModel(m)).toBe(false);
  });
});
