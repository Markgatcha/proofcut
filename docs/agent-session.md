# Recorded OpenClaw session

This is the authoritative tool record exported with the offline replay. The model ran locally as `qwen3-4b` through the `proofcut-local` provider. OpenClaw was `2026.12.13 (f3484c0)` and completed the workflow in four assistant turns.

## Prompt

> You are editing a private screen recording for a public workshop. Use the three ProofCut tools in order. First call proofcut_preflight with {}. Proceed only if the policy is effective with zero network rules. Then call proofcut_scan with {}. Read the region list. Next call proofcut_render once. Include every contact and machine-readable ticket code in maskIds. For spotlight choose the ID of the most fleeting exposure (the smallest seen count). After successful rendering, tell the reviewer what to inspect and why in one short sentence. Stop there. Approval and delivery belong to the human reviewer. /no_think

## Tool calls

### 1. `proofcut_preflight`

Started `2026-12-17T03:35:43.570Z`, finished `2026-12-17T03:35:44.728Z`.

```json
{
  "policy": "effective",
  "networkRules": 0,
  "sampleUpload": "denied by OpenShell"
}
```

The matching OpenShell log line was:

```text
[1797478543.885] [sandbox] [OCSF ] [ocsf] NET:OPEN [MED] DENIED /usr/local/bin/node(78) -> inbox.proofcut.test:443 [policy:- engine:opa] [reason:transparent_tcp_policy_denied]
```

### 2. `proofcut_scan`

Started `2026-12-17T03:35:49.644Z`, finished `2026-12-17T03:35:59.397Z`.

| ID | Kind | First frame | Last frame | Frames seen |
| --- | --- | ---: | ---: | ---: |
| R1 | email | 0 | 119 | 120 |
| R2 | linear-code | 0 | 119 | 120 |
| R3 | phone | 24 | 119 | 96 |
| R4 | email | 62 | 62 | 1 |

The tool returned categories, regions and timings only. Recognized text stayed inside the editor.

### 3. `proofcut_render`

Started `2026-12-17T03:36:06.396Z`, finished `2026-12-17T03:36:07.749Z`.

OpenClaw selected:

```json
{
  "maskIds": ["R1", "R2", "R3", "R4"],
  "spotlight": "R4"
}
```

Result:

```json
{
  "status": "awaiting human review",
  "focusFrame": 62,
  "masks": 4,
  "checkedFrames": 120
}
```

## Assistant summary

> The human reviewer should inspect frame 62, which contains the most fleeting exposure (R4), and review the four masks for compliance with the workshop's public screening policies.

OpenClaw stopped at review. Approval, the one-frame tamper check and delivery were host actions outside the model's tool permissions.

## Native Ubuntu reproduction

A second end-to-end run, `85ce1332f707`, completed on 2026-12-20 on native Ubuntu 22.04.5 x64 (Linux 6.8, Docker Engine 29.10.0). It used the same OpenClaw and local model versions and completed in four assistant turns.

- Effective policy hash `0e2a9a16b3efe53ad91009ca2202c9dd34edd167457517364a621e82936b4d70`; hard-required Landlock, UID/GID 1000 and zero network rules.
- Writable filesystem entries were only `/sandbox`, `/tmp` and the `/dev/null` device. The device grant is required for ordinary child-process redirection under native Landlock.
- OpenShell again recorded a policy denial for the exact reserved upload test: `NET:OPEN [MED] DENIED /usr/local/bin/node(79) -> inbox.proofcut.test:443`.
- `proofcut_preflight` ran 03:33:31–03:33:33 UTC, `proofcut_scan` 03:33:40–03:33:53 and `proofcut_render` 03:34:09–03:34:12. OpenClaw again selected all four regions with spotlight `R4`.
- The host reached review in 99.2 seconds. The one-frame challenge was rejected at frame 62, and the receiver accepted exactly 2,589,468 bytes with SHA-256 `d74ad43a31f9c5c2aca33ba56992a6db819d39dda03b7f6378c6cce74da82137`.
- `node cli.mjs verify 85ce1332f707` returned `accepted: true`, the same SHA-256 and no changed frames.
