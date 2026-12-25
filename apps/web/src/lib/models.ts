/**
 * Chat models only: image, video, speech, embedding and moderation models can't hold a conversation, so they're
 * kept out of every chat model list (picking one gives "cannot be used for chat" errors). Image and video models are
 * used by the generate_image / generate_video tools instead.
 */
const NOT_CHAT =
  /(image|imagine|video|embed|veo|sora|imagen|seedance|seedream|kling|hailuo|omni-flash|runway|flux|ideogram|recraft|stable-diffusion|sdxl|midjourney|nano-banana|muse-|tts|speech|whisper|transcribe|dall-e|moderation|rerank|realtime|codex-auto-review)/i;
const VIDEO = /(video|seedance|kling|veo|sora|hailuo|runway|omni-flash|wan2|luma|pika)/i;
const IMAGE = /(image|nano-banana|flux|seedream|ideogram|dall-e|imagen|recraft|midjourney|sdxl|stable-diffusion)/i;

export const isChatModel = (id: string) => !NOT_CHAT.test(id);
export const isVideoModel = (id: string) => VIDEO.test(id) && !/(edit|extend)$/i.test(id);
export const isImageModel = (id: string) => IMAGE.test(id) && !VIDEO.test(id);
