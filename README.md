# ProofCut

[![Portable review](https://github.com/Markgatcha/proofcut/actions/workflows/review.yml/badge.svg)](https://github.com/Markgatcha/proofcut/actions/workflows/review.yml)

ProofCut helps people check a screen recording before sharing it. A train ticket in the five-second sample shows an email address for exactly one frame. OpenClaw chooses what to redact and where to start reviewing. NVIDIA OpenShell confines the editor. A separate verifier checks every decoded frame, and a local mock inbox accepts only the file the reviewer approved.

<a href="https://github.com/Markgatcha/proofcut/releases/download/v1.0.1/ProofCut-Demo.mp4"><img src="docs/cover.png" alt="ProofCut cover: one frame, 41.7 milliseconds" width="100%"></a>

**Watch the [52-second demo](https://github.com/Markgatcha/proofcut/releases/download/v1.0.1/ProofCut-Demo.mp4), then try the [offline replay](https://github.com/Markgatcha/proofcut/releases/download/v1.0.1/ProofCut-Replay.zip).** The replay runs in a browser and lets you check the approved and edited MP4s locally. Release notes and hashes are on the [v1.0.1 release](https://github.com/Markgatcha/proofcut/releases/tag/v1.0.1). Read the [OpenClaw Challenge entry](https://dev.to/markgatcha/proofcut-caught-a-417-ms-email-leak-and-proved-the-approved-video-byte-for-byte-1mgm).

**Can you spot the second address?** Play [the fictional recording](samples/snowline.mp4) at normal speed. Then look at frame 62, about 2.583 seconds in. Frame numbers start at zero.

**Already have the demo replay?** Extract it, open `index.html` and use **Check a local MP4** on each of the two included files. You can also [change a frame of your choice](#check-the-recorded-files-independently) and test the receiver using just Node and FFmpeg.

## Try the review on Windows, macOS or Linux

Install [Node.js 24.22.2 and npm](https://nodejs.org/dist/v24.22.2/) and [FFmpeg 4.4 or newer](https://ffmpeg.org/download.html) with `ffprobe` and `libx264` on your PATH. ProofCut detects whether FFmpeg supports `-fps_mode` and uses the compatible frame passthrough option. Use a local filesystem with hard-link support, such as NTFS, APFS or ext4.

On Apple Silicon, use the [Node 24.22.2 macOS installer](https://nodejs.org/dist/v24.22.2/node-v24.22.2.pkg) and run `brew install ffmpeg` if you use [Homebrew](https://formulae.brew.sh/formula/ffmpeg). The check below should print `darwin arm64`. If it prints `darwin x64`, check that both Terminal and Node are running natively.

Run these commands from the extracted project directory. Windows users can use Command Prompt or the `npm.cmd` launcher in PowerShell.

```sh
npm ci --ignore-scripts
npm run check
npm start
```

Open the local address printed after scanning. The portable path uses local Tesseract OCR, a deterministic edit plan and FFmpeg. It runs without a model, Docker or login. The [full challenge workflow](#run-openclaw-and-nvidia-openshell) adds the OpenClaw plugin, local model, OpenShell editor and policy evidence.

1. In **Compare**, drag the divider. Step with the arrow keys to see the one-frame email appear and disappear. Click any finding to jump to its first frame.
2. Inspect **Cut** from the beginning. Check all four masks and review the full video for anything detection missed. **Run evidence** includes the selected frame's SHA-256 and each mask's boundaries.
3. Choose **Approve this cut**, then **Jump to focus** and **Change one frame**. The orange outline marks a brightness change inside the mask. The receiver rejects the copy and reports the changed frame. You can choose any frame before making the edit.
4. Choose **Send to mock inbox**. Save the accepted cut and receipt. The mock inbox is a directory on the host. Press Ctrl+C to close the local review server.

`npm test` exercises the real scan, render, verifier, approval, rejection, retry and delivery paths. `npm run demo` runs an automated approval for the included fictional recording. It prints a run ID you can reopen with `node cli.mjs studio RUN_ID`. Replace `RUN_ID` with the printed 12-character identifier in all examples.

## Run OpenClaw and NVIDIA OpenShell

The full workflow runs a local Qwen3 4B model on CPU. It needs Bash, curl, tar, SHA-256 utilities, Node 24.22.2, npm, FFmpeg with libx264 and a running Docker Engine 28 or newer with Linux containers. Allow several GB for the 2.5 GB model, npm packages and images. Downloads happen during setup. A GPU, model subscription and hosted API key are unnecessary.

| Platform | Portable studio and verifier | Full OpenShell workflow |
| --- | --- | --- |
| Windows x64 | Tested on Windows Server 2022, FFmpeg 9.0.2; CI passes on Windows Server 2025 | Use Ubuntu under WSL2. The recorded run used Docker Engine 29.5.3 inside WSL2. NVIDIA lists WSL2 with Docker Desktop as experimental. |
| Ubuntu x64 | Tested under WSL2 with FFmpeg 6.1.1 and on Ubuntu 22.04 with FFmpeg 4.4.2; CI passes on Ubuntu 22.04 and 24.04 | End-to-end run verified on native Ubuntu 22.04.5 x64 (kernel 6.8, Docker Engine 29.10.0) and under WSL2. |
| Ubuntu ARM64 | CI passes on Ubuntu 24.04 ARM64 | ARM64 binaries and image manifests checked. Runtime verification pending. |
| Apple Silicon macOS | Tested on macOS 26.6.2, M4 Pro VM, FFmpeg 9.0.2. All 14 tests and the signed replay passed. | OpenClaw loaded all three tools. OpenShell CLI, policy lint and gateway configuration passed. The VM lacked Docker and nested virtualization, so live enforcement on macOS remains unverified. |
| Intel macOS | Portable path only, unverified | Outside the bundled OpenShell installer targets. |

Use Ubuntu's Linux filesystem for a WSL checkout, with Node, FFmpeg and Docker accessible inside Ubuntu. On Apple Silicon use a native ARM64 terminal and Docker Desktop. For Docker Desktop enable **Settings → Resources → Network → Enable host networking** and restart Docker. OpenShell's Docker supervisor uses host networking. The editor has its own restricted policy. Keep the local gateway on a trusted single-user machine. It uses loopback-only HTTP without login. [OpenShell platform matrix](https://github.com/ai-openshell/openshell/blob/v0.1.12/docs/about/support-matrix.mdx) · [Docker driver](https://github.com/ai-openshell/openshell/blob/v0.1.12/docs/how-it-works/sandboxes/runtimes.mdx) · [Docker Desktop host networking](https://docs.docker.com/engine/network/drivers/host/)

Run setup once from the project root. This installs the locked OpenClaw dependencies under `.proofcut/runtime`, checks the OpenShell and Qwen downloads, lints the policy and builds the editor image from a digest-pinned Node base image. Repeat after changing the editor.

```bash
bash integration/runtime.sh install
```

Run each command below in a separate terminal at the project root. Leave the gateway and model running during the edit. The first launch generates local keys and a SQLite database.

```bash
# Terminal 1
bash integration/runtime.sh gateway

# Terminal 2
bash integration/runtime.sh model

# Terminal 3, after the gateway and model are ready
bash integration/runtime.sh run
```

The runner checks the gateway on port 18480 and model health on 18489. Port 18481 is reserved for gateway health. If the model is still loading, let it finish and repeat the third command. The CLI prints a sandbox name, policy evidence, tool calls and the command to open review. Run that command in the third terminal.

```bash
node cli.mjs studio RUN_ID
```

**To reproduce the automated fixture** use the following commands in terminal 3. The demo supplies its own clearly labelled test approval. Export accepts only the bundled sample after a completed OpenClaw run, recorded policy denial, rejected edit and verified delivery. Choose a new folder.

```bash
bash integration/runtime.sh demo
node cli.mjs verify RUN_ID
node cli.mjs export RUN_ID ProofCut-Replay
```

Press Ctrl+C in the model and gateway terminals after use. The controller requests sandbox deletion when the agent exits. If an interrupted run leaves a sandbox behind, check the run name before deleting that specific sandbox.

```bash
export OPENSHELL_GATEWAY_ENDPOINT=http://127.0.0.1:18480
.proofcut/runtime/openshell sandbox list
.proofcut/runtime/openshell sandbox delete cut-RUN_ID
```

OpenShell must report an effective hard-required Landlock policy with zero network rules, the expected filesystem paths and non-root UID/GID 1000. The sample also requires a matching OpenShell denial. If qualification fails, check the Docker host, kernel support and network mode in the upstream platform matrix. The portable studio can run independently.

## What the agent actually does

The exact prompt, tool arguments, timings and recorded OpenShell denial are preserved in [the recorded agent session](docs/agent-session.md). The host starts a dedicated OpenClaw session with a local provider and three allowed tools from [the plugin](integration/plugin/index.mjs). The controller creates a short-lived [OpenShell editor](integration/editor.yaml). The plugin invokes the OpenShell CLI for policy, file transfer and execution. The agent and local model run on the host. The sandbox runs the editor.

1. **`proofcut_preflight`** checks the effective policy before staging the clip. For the exact SHA-256 of the fictional fixture only, the editor attempts a raw upload to the reserved test destination `inbox.proofcut.test`. It must receive a permission error and the controller must find the corresponding policy denial in the OpenShell log. Other clips skip the upload exercise.
2. **`proofcut_scan`** runs English OCR on every frame and looks for vertical stripe patterns. The model gets region IDs, categories, frame ranges and counts. The tool omits raw pixels and recognized strings. The controller records the successful calls separately from the assistant's summary.
3. **`proofcut_render`** takes the model's mask IDs and review spotlight. The controller requires coverage of every detected region and checks that the spotlight is one of the most fleeting detections. FFmpeg paints opaque rectangles, strips audio and source metadata, and renders a lossless H.264 cut. The host checks the policy hash again, downloads that cut and compares its digest.
4. The [host verifier](lib/media.mjs) decodes source and cut, paints the expected black rectangles into the raw source Y, U and V planes and compares every byte with the output. It also checks stream count, format, metadata keys, dimensions, rate and frame count. It stores a SHA-256 for every output frame.
5. **Approval and delivery are host actions.** The [release code](lib/release.mjs) re-verifies the candidate on approval. An ephemeral Ed25519 key signs the file digest, length, timeline proof and a digest of the scan, policy and agent report. Only its public key is serialized. The receiver verifies the signature with the expected fingerprint and checks the exact candidate bytes before publishing them. The model has no release tool.

### What to expect

| Finding | Seen in sample | Mask active |
| --- | --- | --- |
| Ticket email | 0–119 | 0–119 |
| Ticket barcode candidate | 0–119 | 0–119 |
| Phone notification | 24–119 | 22–119 |
| Transient email | 62 | 60–64 |

The two-frame padding on both ends gives **343 active mask checks across 120 frames**. A recorded CPU run took 60.9 seconds to reach review with the services already running. Encoding versions can produce different container hashes, so compare a candidate against its own approval.

### Try the same detector at one frame per second

This keeps frames 0, 24, 48, 72 and 96. The sampled run finds the ticket email, the barcode and the phone number. It misses the second address completely.

```sh
ffmpeg -i samples/snowline.mp4 -vf "select='not(mod(n,24))',setpts=N/TB" -r 1 -an -c:v libx264 -qp 0 sampled.mp4
node cli.mjs prepare sampled.mp4
```

### Move the exposure

The following variation trims 25 frames, shifts the image 80 pixels right and 40 down, and drops audio. Run it with the full environment active.

```bash
ffmpeg -i samples/snowline.mp4 -vf "trim=start_frame=25,setpts=PTS-STARTPTS,pad=iw+80:ih+40:80:40:black" -an -c:v libx264 -qp 0 shifted.mp4
bash integration/runtime.sh run shifted.mp4
```

OpenClaw selected frame **37** on this 95-frame variation. The verifier checked 290 active masks. The tool trace showed that the upload exercise was skipped. To run locally on another recording, use `node cli.mjs prepare path/to/clip.mp4` and then the printed studio command.

## Check the recorded files independently

The offline replay opens from its extracted `index.html` in a modern desktop browser. It checks the signed approval on load where Web Crypto supports Ed25519. **Check a local MP4** hashes the selected file locally and recognizes the two included file digests. The JPEG previews are for navigation. The CLI decodes the actual MP4s to locate changed frames.

The recorded run `04f044406fbf` used this public key fingerprint. For your own runs keep a separate copy of the fingerprint shown in **Run evidence**. A key supplied entirely by a replay proves internal consistency. A separately trusted fingerprint lets the verifier detect replacement of the key as well.

```text
408045e6c2eb0ada6a64ed67503d65793250e4bfd4e172614438a5bef08ad7d6
```

Place the extracted `ProofCut-Replay` folder beside the project folder. From the project root, run this command using only Node 24.22.2 and FFmpeg with ffprobe and libx264. You can skip npm installation for these checks.

```sh
node cli.mjs verify-replay ../ProofCut-Replay 408045e6c2eb0ada6a64ed67503d65793250e4bfd4e172614438a5bef08ad7d6 91
```

Choose any frame from **0 to 119** in place of 91. The command checks the pinned approval, recorded policy and tool evidence, receipt, all 120 frames against the fictional source, and the rejected copy. It then creates a fresh edit in a temporary folder, passes it through the same receiver and removes the temporary files. Expect `editedFrames` to contain 62 and `challenge` to report `accepted` as false with your chosen frame in `changed`. Omit the frame to check the recording alone.

To verify a candidate individually, use its path as the second argument after `verify`.

```sh
node cli.mjs verify ../ProofCut-Replay/receipt.json ../ProofCut-Replay/approved-cut.mp4 408045e6c2eb0ada6a64ed67503d65793250e4bfd4e172614438a5bef08ad7d6
node cli.mjs verify ../ProofCut-Replay/receipt.json ../ProofCut-Replay/edited-copy.mp4 408045e6c2eb0ada6a64ed67503d65793250e4bfd4e172614438a5bef08ad7d6
```

The first exits 0. The second exits 2 with `"changed": [62]`. A container-only edit also exits 2, even with `"changed": []`. A different or undecodable timeline reports `null`. An invalid signature or unreadable input exits 1.

### Same pictures, different file

The Apple Silicon run produced a 2,589,467-byte MP4. The Linux replay contains 2,589,468 bytes. All 120 decoded frame hashes matched. Each run accepted its own export, and the Linux approval rejected the Mac export with `"changed": []`.

To compare your own export, run `npm run demo`, then substitute its run ID below. You can expect an exact match if your encoder produced the same file as the recorded run. Otherwise check the exit code and the changed frames.

```sh
node cli.mjs verify ../ProofCut-Replay/receipt.json .proofcut/RUN_ID/cut.mp4 408045e6c2eb0ada6a64ed67503d65793250e4bfd4e172614438a5bef08ad7d6
```

## Scope and limits

- Use trusted, short, upright, constant-rate MP4 recordings with an even-sized `yuv420p` video track. Limits are 80 MiB input, 1–60 fps, 480 frames, 1,920 pixels per dimension and 224 MiB decoded (`width × height × 1.5 × frames`). The verifier and review previews also decode on the host. Choose a local filesystem with room for extracted frames.
- The detector looks for email-like lines, lines with 9–16 digits and linear barcode-like stripes. It can miss small, blurred or moving text and flag unrelated numbers. It requires 1–96 candidates. Faces, voice content, passwords and QR codes need separate review. Audio is discarded. Pixel verification proves that the planned edits were applied. A reviewer still has to decide whether the clip is safe to share.
- The demo assumes a trusted host, local reviewer and local services. The signing key represents one review session. It does not establish a person's identity or protect against a compromised host. The OpenShell denial tests one specific attempted network action. Delivery writes to a local mock inbox.
- Runs stay under `.proofcut/RUN_ID` with the original recording, previews during review, evidence, and any delivered file. Stop the reviewer and remove the specific run folder when finished. Keep the entire `.proofcut` directory private. Only the fictional example supports replay export.

## Credits

Built for the [OpenClaw Challenge, Round 2](https://dev.to/challenges/openclaw-2026-12-16). The plugin, verifier, studio, fictional Snowline artwork and sample were made for this entry with development assistance from Cognition's Devin. The challenge film uses an original synthesized score. The project uses the following prior work.

- [OpenClaw 2026.12.13](https://github.com/openclaw/openclaw) and [NVIDIA OpenShell 0.1.12](https://github.com/ai-openshell/openshell/tree/v0.1.12). The [gateway configuration](integration/gateway.toml) adapts NVIDIA's Docker example under [Apache-2.0](integration/OpenShell-LICENSE.txt).
- [Qwen3 4B Q4_K_M](https://huggingface.co/Qwen/Qwen3-4B-GGUF) from the Qwen team at Alibaba Cloud, served locally through [llama.cpp](https://github.com/ggml-org/llama.cpp). Model-generated text appears as the recorded assistant's review note.
- [Node.js](https://nodejs.org/), [Docker](https://www.docker.com/), [FFmpeg](https://ffmpeg.org/), [x264](https://www.videolan.org/developers/x264.html), [Tesseract.js](https://github.com/naptha/tesseract.js) and [English OCR data](https://www.npmjs.com/package/@tesseract.js-data/eng).
- [DM Sans](https://fonts.google.com/specimen/DM+Sans) and [IBM Plex Mono](https://fonts.google.com/specimen/IBM+Plex+Mono) via Fontsource under the SIL Open Font License. The offline bundle includes their license texts.

No paid model or cloud service is required to run ProofCut. Docker Desktop's licensing depends on your organization. The recorded demo used Docker Engine.
