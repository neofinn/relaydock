---
name: openwhispr
description: OpenWhispr, an open-source voice dictation app (a Wispr Flow alternative, MIT) that types what you say into any app, offline with local Whisper/Parakeet models. Use when the user wants dictation on their computer, or to transcribe audio files in a project with local Whisper.
---
# OpenWhispr: speak instead of typing

- Repo: https://github.com/OpenWhispr/openwhispr (MIT). Docs: https://docs.openwhispr.com
- Replaces Wispr Flow: a desktop app (macOS, Windows, Linux). Press a hotkey, speak, and the text is typed into any
  app. Local models (Whisper, NVIDIA Parakeet) work fully offline; cloud transcription with your own keys is
  optional. Also imports audio/video files and YouTube links for transcripts, with speaker detection.

## Dictation is on the user's computer
Point the user to the download on the repo's README (or build: `git clone`, `npm install`, `npm run dev`).
RelayDock can't dictate on their computer. On the phone, the keyboard's own microphone button works in RelayDock's chat.

## Transcribing files in a project
For audio or video the user uploads, transcribe locally in the environment with faster-whisper (no key needed):
```sh
pip install --user faster-whisper
python3 - <<'PY'
from faster_whisper import WhisperModel
model = WhisperModel("small", device="cpu", compute_type="int8")
segments, info = model.transcribe("input.mp3", vad_filter=True)
for s in segments: print(f"[{s.start:.1f}-{s.end:.1f}] {s.text.strip()}")
PY
```
Use `small` for speed and `medium` for accuracy on CPU; extract audio from video first with
`ffmpeg -i input.mp4 -vn -ac 1 -ar 16000 input.wav`. For Hindi or Hinglish pass `language="hi"` or let it detect.
