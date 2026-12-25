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

describe("media models", () => {
  it("sorts image and video models", async () => {
    const { isImageModel, isVideoModel } = await import("./models");
    for (const m of ["grok-imagine-image", "grok-imagine-image-2.0", "seedream-5.5", "nano-banana-pro", "flux-3", "gpt-image-1", "ideogram-4.6"]) {
      expect(isImageModel(m)).toBe(true);
      expect(isVideoModel(m)).toBe(false);
    }
    for (const m of ["grok-imagine-video-1.5", "seedance-2.5", "seedance-2.0-mini", "kling-4.0", "veo-3.1", "gemini-omni-flash-1.2", "sora-2"]) {
      expect(isVideoModel(m)).toBe(true);
      expect(isImageModel(m)).toBe(false);
    }
    expect(isImageModel("gpt-5")).toBe(false);
    expect(isVideoModel("claude-opus-4-1")).toBe(false);
  });
});
