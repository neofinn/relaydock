---
name: openhiggsfield
description: Open Higgsfield AI, now Open Generative AI (MIT), an open-source AI image, video, lip-sync and cinema studio (a Higgsfield alternative) using hosted models through MuAPI or local engines. Use when the user wants AI images or videos from prompts or photos, or wants this studio set up.
---
# Open Higgsfield AI (Open Generative AI): AI image and video studio

- Repo: https://github.com/Anil-matcha/Open-Higgsfield-AI, now published as
  https://github.com/Anil-matcha/Open-Generative-AI (MIT).
- Replaces Higgsfield: one studio for text-to-image, image-to-image, text/image-to-video, lip sync, AI clipping
  and multi-shot "cinema", across many hosted models (Kling, Veo, Sora, Hailuo, Seedance, Qwen Image and more).

## How it works and what it costs
The studio is free, but hosted models run through MuAPI (https://muapi.ai) with the user's MuAPI key, and every
generation spends their credits. The desktop app (macOS, Windows, Linux installers on the releases page) can also
run some models locally (sd.cpp for Stable Diffusion images; Wan2GP for video on an NVIDIA/AMD GPU) with no key.

## In RelayDock
- To generate from a project: the user saves a MuAPI key in Connections (or the key of a model API they already
  have, such as xAI Grok Imagine, Google Veo or Kling). Read that API's docs with api_docs, submit the job, poll
  until it is done, download the result into the project and send it to the user. Say the estimated cost first.
- Image and video models are not chat models: never pick one as the chat's model.
- To run the studio itself, the user installs the desktop app on their computer; it isn't a server app.

## Use responsibly
Only edit photos or make videos of real people (children especially) with the consent of the person or their
parent, and never to deceive. Follow each model provider's content rules.
