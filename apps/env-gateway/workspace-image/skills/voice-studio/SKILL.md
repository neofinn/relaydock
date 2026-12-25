---
name: voice-studio
description: VoiceStudio (formerly OmniVoice Studio), an open-source local ElevenLabs alternative (AGPL-3.0) for text-to-speech, voice cloning and design, dubbing, transcription and audiobooks, with a local API and MCP. Use to set it up on the user's server or computer, or to make voice-overs through its API.
---
# VoiceStudio: AI voices on your own machine

- Repo: https://github.com/debpalash/VoiceStudio (AGPL-3.0; model weights and voices have their own licences).
- Replaces ElevenLabs: text-to-speech in many languages, voice cloning and voice design, multi-speaker video dubbing,
  transcription, dictation and audiobooks. Runs on CPU, NVIDIA CUDA, AMD ROCm or Apple MPS.

## Where to run it
Best on a computer with a GPU (desktop installers on the repo's releases page). A VPS without a GPU works on CPU
but is slow for long audio: say so before suggesting it.

## Install on the user's server (the server technician does this)
From the README (CPU image; NVIDIA, ROCm and Compose variants are in docs/install/docker.md):
```sh
export OMNIVOICE_API_KEY="$(openssl rand -hex 32)"
docker run -d --name omnivoice --restart unless-stopped -p 127.0.0.1:3900:3900 \
  -e OMNIVOICE_API_KEY -e OMNIVOICE_DATA_DIR=/app/omnivoice_data \
  -v omnivoice-data:/app/omnivoice_data ghcr.io/debpalash/voicestudio:stable
```
Give the user the API key (it's their secret). To use it from projects, publish it on a subdomain with HTTPS:
the API key protects the API, but the README warns the web app has no other sign-in, so keep it behind the key
or a private network.

## Use it from RelayDock
Save the URL and API key in Connections. The local API is documented in the repo at docs/speech-platform.md and
MCP in docs/mcp.md: read them (github_read_file or api_docs) before calling, rather than guessing endpoints.
Voice cloning needs the voice owner's consent: only clone the user's own voice or one they have rights to.
