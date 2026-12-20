import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { changedFrames, ffmpeg, frameSyncArgs, hashFile, makeVariant, verifyCut } from './media.mjs'
import { denialEvent, requireEditorPolicy } from './openshell.mjs'
import { sampleSha } from './plan.mjs'
import { checkReview, receive } from './release.mjs'
import { read, reviewState, root, sample } from './run.mjs'

const recordPrefix = 'window.PROOFCUT_RECORD = '

function checkRecording(state, source, cut, copy) {
  const { approval, proof, rejection, receipt, policy, agent } = state
  if (proof.sourceSha !== sampleSha || hashFile(source) !== sampleSha ||
      !policy?.denial || !agent || rejection?.accepted !== false || !receipt ||
      approval?.body.mode !== 'fixture-test' || !approval.body.evidenceSha) {
    throw new Error('Replay requires a completed agent-demo with the fictional sample')
  }
  checkReview(state)
  requireEditorPolicy(policy.current, 'cut-' + state.id)
  if (!denialEvent(policy.denial.line)) throw new Error('Missing recorded OpenShell denial')
  const { focus, spotlight, ...pixels } = proof
  if (!isDeepStrictEqual(verifyCut(source, cut, proof.masks), pixels) ||
      hashFile(copy) !== rejection.sha256 ||
      !isDeepStrictEqual(changedFrames(copy, proof), rejection.changed) ||
      rejection.changed.length !== 1) throw new Error('Replay evidence mismatch')
}

// Read only the data literal. Never execute scripts from a supplied replay.
export function verifyReplay(directory, fingerprint, frameNumber) {
  const script = readFileSync(join(directory, 'assets', 'run.js'), 'utf8')
  if (!script.startsWith(recordPrefix)) throw new Error('Unrecognized ProofCut recording')
  const state = JSON.parse(script.slice(recordPrefix.length))
  if (state.approval.fingerprint !== fingerprint) throw new Error('Approval public key mismatch')
  if (!isDeepStrictEqual(read(join(directory, 'receipt.json')), state.receipt)) {
    throw new Error('Receipt differs from the recorded delivery')
  }
  const cut = join(directory, 'approved-cut.mp4')
  checkRecording(state, sample, cut, join(directory, 'edited-copy.mp4'))
  const { proof, policy, agent, rejection } = state
  const result = {
    run: state.id, fingerprint, tools: agent.tools.map(tool => tool.name), denial: policy.denial.line,
    framesVerified: proof.hashes.length, maskChecks: proof.checks, approvedSha256: proof.cutSha,
    deliveredBytes: proof.bytes, editedFrames: rejection.changed
  }
  if (frameNumber === undefined) return result
  if (!/^\d+$/.test(frameNumber) || Number(frameNumber) >= proof.info.frames) {
    throw new Error('Choose a frame from 0 to ' + (proof.info.frames - 1))
  }
  const temp = mkdtempSync(join(tmpdir(), 'proofcut-check-'))
  try {
    const copy = join(temp, 'challenge.mp4')
    const { changed } = makeVariant(cut, copy, proof, Number(frameNumber))
    const verdict = receive(join(temp, 'inbox.mp4'), readFileSync(copy), state.approval, fingerprint)
    if (verdict.accepted) throw new Error('The receiver accepted an altered cut')
    return { ...result, challenge: { ...verdict, changed } }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

// JPEGs are navigation previews only. Preserve the exact MP4 and receipt bytes.
export function exportReplay(run, destination) {
  const state = reviewState(run)
  const { rejection } = state
  checkRecording(state, run.source, run.delivered, run.variant)
  const target = resolve(destination)
  if (existsSync(target)) throw new Error('Choose a new output folder')
  const temp = target + '.' + randomUUID()
  const frames = join(temp, 'frames')
  const assets = join(temp, 'assets')
  mkdirSync(frames, { recursive: true })
  try {
    mkdirSync(assets)
    copyFileSync(run.delivered, join(temp, 'approved-cut.mp4'))
    copyFileSync(run.variant, join(temp, 'edited-copy.mp4'))
    copyFileSync(run.receipt, join(temp, 'receipt.json'))
    copyFileSync(join(root, 'web', 'studio.css'), join(assets, 'studio.css'))
    copyFileSync(join(root, 'web', 'review.mjs'), join(assets, 'review.js'))
    const families = [
      ['@fontsource-variable/dm-sans', 'dm-sans-latin-wght-normal', 'sans'],
      ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-500-normal', 'mono']
    ]
    for (const [font, file, short] of families) {
      const dir = join(root, 'node_modules', font)
      copyFileSync(join(dir, 'files', file + '.woff2'), join(assets, short + '.woff2'))
      copyFileSync(join(dir, 'LICENSE'), join(assets, short + '-LICENSE.txt'))
    }
    const html = readFileSync(join(root, 'web', 'index.html'), 'utf8')
      .replace('./studio.css', './assets/studio.css')
      .replace('<script type="module" src="./review.mjs"></script>',
        '<script src="./assets/run.js"></script>\n  <script defer src="./assets/review.js"></script>')
    writeFileSync(join(temp, 'index.html'), html)
    const data = JSON.stringify({ ...state, fixture: true }).replaceAll('<', '\\u003c')
    writeFileSync(join(assets, 'run.js'), recordPrefix + data + '\n')
    for (const [file, name] of [[run.source, 'source'], [run.delivered, 'cut'], [run.variant, 'variant']]) {
      const edit = name === 'variant' ? ['-vf', 'select=eq(n\\,' + rejection.changed[0] + ')', '-frames:v', '1'] : []
      const start = name === 'variant' ? rejection.changed[0] : 0
      ffmpeg(['-i', file, '-map', '0:v:0', ...edit, ...frameSyncArgs(), '-q:v', '3',
        '-start_number', String(start), join(frames, name + '-%d.jpg')])
    }
    renameSync(temp, target)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
  return target
}
