/**
 * Chat models only: image, video, speech, embedding and moderation models can't hold a conversation, so they're
 * kept out of every chat model list (picking one gives "cannot be used for chat" errors).
 */
const NOT_CHAT =
  /(image|imagine|video|embed|veo|sora|imagen|seedance|kling|runway|flux|stable-diffusion|sdxl|midjourney|nano-banana|muse-|tts|speech|whisper|transcribe|dall-e|moderation|rerank|realtime|codex-auto-review)/i;

export const isChatModel = (id: string) => !NOT_CHAT.test(id);
