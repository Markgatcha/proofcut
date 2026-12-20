---
title: "ProofCut caught a 41.7 ms email leak—and proved the approved video byte-for-byte"
published: false
tags: openclawchallenge, privacy, security, opensource
cover_image: https://raw.githubusercontent.com/Markgatcha/proofcut/main/docs/cover.png
---

*This is a submission for the [OpenClaw Challenge: Round 2](https://dev.to/challenges/openclaw-2026-12-16).*

## What it does

How many email addresses can you spot in the first five seconds? Watch once at normal speed.

<video controls preload="metadata" width="100%" poster="https://raw.githubusercontent.com/Markgatcha/proofcut/main/docs/cover.png" src="https://github.com/Markgatcha/proofcut/releases/download/v1.0.0/ProofCut-Demo.mp4"></video>

[Open the 52.5-second demo video](https://github.com/Markgatcha/proofcut/releases/download/v1.0.0/ProofCut-Demo.mp4)

I built ProofCut for people who share bug reports, tutorials and product walkthroughs. A notification can flash between two clean screenshots. Pause the video on the right frame and anyone can read it.

The fictional ticket shows one email address for the entire trip. Another flashes above the train for **one frame**. I tried the same detector two ways.

| Frames examined | What it found |
| --- | --- |
| One per second, starting at zero | Ticket email, barcode, phone number |
| All 120 frames | All three, plus the second email at frame 62 |

ProofCut opens the review at frame 62. Drag the divider across the original and the cut, then step back one frame. The address disappears.

The important part is not that an agent said the video was safe. A judge can independently recheck every frame, change any frame they choose, and watch the receiver reject that copy.

## How it works

I gave OpenClaw three tools. The local model gets the timing and type of each finding. The recognized text stays inside the editor.

1. `proofcut_preflight` checks the effective NVIDIA OpenShell policy and confirms the fictional upload test was blocked.
2. `proofcut_scan` runs OCR and detects barcode-like stripes inside the sandbox. The four regions appear in 120, 120, 96 and 1 frames.
3. `proofcut_render` takes OpenClaw's mask IDs and review focus. The plugin checks that every finding is covered and the briefest exposure is highlighted. FFmpeg masks the footage and removes audio inside OpenShell.

OpenClaw stops there. On the host, an independent verifier paints the expected black rectangles onto the decoded source and compares every byte of every frame with the cut. That catches changes outside the masks too. A reviewer still needs to watch for details the detector missed.

When the reviewer approves, an Ed25519 signature binds the file's SHA-256, length, frame hashes and a digest of the scan, policy and tool record. A separate local receiver checks the approval before saving the file.

## Demo

At **0:11**, look for the OpenShell denial. At **0:35**, a 64 × 20 pixel patch changes inside one mask. The mock inbox rejects the copy. The final five seconds show the clip it accepted.

The video condenses a real run, reformats the recorded CLI output for readability and labels the automated test approval. The live workflow waits for a person.

Extract the replay, open `index.html` and choose **Check a local MP4**. Pick `edited-copy.mp4`, then `approved-cut.mp4`. The browser hashes both locally. **Run evidence** shows the policy, tool calls and frame hashes. [Download the offline replay](https://github.com/Markgatcha/proofcut/releases/download/v1.0.0/ProofCut-Replay.zip)

## Track

**Workshop Wonders.** ProofCut handles the tedious parts of preparing a public bug report. It turned 120 frames into four review points, placed and checked 343 masks across those frames, stripped audio and checked the final attachment. The recorded CPU run reached review in 60.9 seconds with the local services running.

I also trimmed the first 25 frames and shifted the image right and down. OpenClaw picked **frame 37** on that version. The masks moved with the ticket.

## North Pole Security: NVIDIA OpenShell Award

I'm entering **North Pole Security** for Best Implementation of NVIDIA OpenShell.

OpenClaw and the local model run on the host. OpenShell confines the editor that reads the original, runs OCR and renders the video. Its effective policy requires Landlock, runs as UID/GID 1000, permits writes under `/sandbox` and `/tmp`, and has zero network rules.

Only the fictional sample's SHA-256 enables the upload test. When the editor tried to send the 615,203-byte original to a reserved test address, OpenShell recorded this event.

```text
NET:OPEN [MED] DENIED /usr/local/bin/node(78) -> inbox.proofcut.test:443 [policy:- engine:opa] [reason:transparent_tcp_policy_denied]
```

The same editor finished the permitted render. The mock inbox on the host accepted all 2,589,468 approved bytes.

The Mac export was **one byte shorter** than the Linux export. All 120 decoded frame hashes matched. The Mac accepted its own approved file. When I checked that file against the Linux approval, ProofCut rejected it and reported zero changed frames. The signature covers the entire MP4.

### OpenShell feedback

A failed request could have been a DNS problem. OpenShell's destination-specific log let me match the editor's permission error to a policy decision and turn it into a repeatable test.

Setup took more work. Offline policy lint, a running Docker driver and an effective sandbox policy are three separate checks. I'd like a single readiness command that reports driver connectivity, Docker networking and Landlock support before the first edit.

Native Ubuntu exposed one filesystem detail: with hard-required Landlock, Node's ordinary child-process redirection failed while `/dev/null` was only readable. Moving that device to the policy's writable list fixed the scan without opening any storage path. A lint-time hint or a more precise `EACCES` target would have saved a long detour.

## Setup

No login or testing credentials are required. The portable review uses only local files, and the full workflow uses a local model.

With Node 24.22.2 and FFmpeg 4.4+ including ffprobe and libx264, extract the replay beside the project. From the project root, try **any frame from 0 through 119** in place of 91. [Get the source and full setup instructions](https://github.com/Markgatcha/proofcut)

```sh
node cli.mjs verify-replay ../ProofCut-Replay 408045e6c2eb0ada6a64ed67503d65793250e4bfd4e172614438a5bef08ad7d6 91
```

This checks the signature against the public key fingerprint, decodes both MP4s and compares the cut with the original. Look for the recorded change at 62, then `accepted: false` for a fresh edit at your chosen frame.

For the live OpenClaw run, use Docker Engine 28+ with Linux containers. Run `bash integration/runtime.sh install`, then start `bash integration/runtime.sh gateway` and `bash integration/runtime.sh model` in separate terminals. Once both are ready, run `bash integration/runtime.sh run` and follow the printed review command.

For portable review, run `npm ci --ignore-scripts` and `npm start`. This path uses local OCR and a deterministic edit plan. All 14 tests passed on Windows x64, Ubuntu 24.04 under WSL2, Ubuntu 22.04 with FFmpeg 4.4.2 and macOS 26.6.2 on Apple Silicon. CI passes on Ubuntu x64, Ubuntu ARM64, Windows x64 and Apple Silicon macOS.

I ran the full OpenShell workflow end-to-end on native Ubuntu 22.04.5 x64 (Linux 6.8, Docker Engine 29.10.0) in addition to the recorded WSL2 run. The native run completed in 99.2 seconds: zero network rules, a matching policy denial, all three OpenClaw tool calls, one-frame rejection and exact-byte delivery. On the Mac, OpenClaw loaded all three tools and OpenShell validated the policy and gateway configuration. The Mac VM lacked Docker and nested virtualization. Live enforcement on macOS and runtime testing on Linux ARM64 remain unverified.

## Agent Session

OpenClaw passed `{"maskIds":["R1","R2","R3","R4"],"spotlight":"R4"}` to the renderer. Local Qwen3 4B wrote the review note. [Read the recorded prompt, tool arguments, timings and OpenShell denial](https://github.com/Markgatcha/proofcut/blob/main/docs/agent-session.md).

> The human reviewer should inspect frame 62, which contains the most fleeting exposure (R4), and review the four masks for compliance with the workshop's public screening policies.

**Credits and disclosures**

I built the plugin, verifier, review interface and fictional Snowline recording for this round with development and production assistance from Cognition's Devin. The demo uses original artwork and a synthesized score. The gateway configuration adapts NVIDIA's Apache-2.0 Docker example. The source includes the license and dependency lockfiles.

The agent uses OpenClaw 2026.12.13 and the Qwen team's Qwen3 4B Q4_K_M from Alibaba Cloud, served locally through llama.cpp. No login, paid model API or hosted service is required to run ProofCut. [OpenClaw](https://github.com/openclaw/openclaw) · [NVIDIA OpenShell 0.1.12](https://github.com/ai-openshell/openshell/tree/v0.1.12) · [Qwen](https://huggingface.co/Qwen/Qwen3-4B-GGUF) · [llama.cpp](https://github.com/ggml-org/llama.cpp)

The runtime uses Node.js, Docker, Tesseract.js with English recognition data, FFmpeg and x264. The review interface uses DM Sans and IBM Plex Mono via Fontsource. I used Pillow and FFmpeg to compose the demo. [Tesseract.js](https://github.com/naptha/tesseract.js) · [English data](https://www.npmjs.com/package/@tesseract.js-data/eng) · [FFmpeg](https://ffmpeg.org/) · [x264](https://www.videolan.org/developers/x264.html) · [Fontsource](https://fontsource.org/) · [Pillow](https://python-pillow.org/)
