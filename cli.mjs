#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { inspect } from './lib/media.mjs'
import { approve, challenge, compare, deliver } from './lib/release.mjs'
import { createRun, prepareLocal, read, runFiles, sample } from './lib/run.mjs'
import { prepareAgent } from './lib/agent.mjs'
import { studio } from './lib/studio.mjs'
import { exportReplay, verifyReplay } from './lib/export.mjs'

const [command = 'help', arg, value, extra] = process.argv.slice(2)

function printCut(run, proof) {
  console.log('Run', run.id, '•', proof.info.frames, 'frames checked •', proof.checks, 'mask checks')
  console.table(proof.masks.map(({ id, kind, first, last, seen }) => ({ id, kind, first, last, seen })))
  console.log('Review frame', proof.focus, '• Cut SHA-256', proof.cutSha)
}

async function prepare(agent) {
  const run = createRun(arg || sample)
  const start = performance.now()
  console.log('Run', run.id, '•', agent ? 'OpenClaw + OpenShell' : 'Local OCR + FFmpeg')
  const progress = (i, n) => { if (i % 24 === 0 || i === n) console.log('Scanned', i, '/', n) }
  const proof = agent ? await prepareAgent(run) : await prepareLocal(run, progress)
  printCut(run, proof)
  console.log('Ready for review in', ((performance.now() - start) / 1000).toFixed(1), 's')
  return run
}

async function show(run) {
  const { base, server } = await studio(run)
  console.log('Review locally at', base)
  console.log('Press Ctrl+C to close this review.')
  const stop = () => server.close()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

async function main() {
  switch (command) {
    case 'doctor': {
      console.log('Node', process.version, process.platform, process.arch)
      for (const name of ['ffmpeg', 'ffprobe']) {
        console.log(execFileSync(name, ['-version'], { encoding: 'utf8' }).split('\n')[0])
      }
      const encoders = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' })
      if (!/\blibx264\b/.test(encoders)) throw new Error('FFmpeg with libx264 required')
      console.log('Sample', inspect(sample).frames, 'frames')
      break
    }
    case 'studio':
      await show(arg ? runFiles(arg) : await prepare(false))
      break
    case 'prepare':
    case 'agent': {
      const run = await prepare(command === 'agent')
      console.log('Open review with node cli.mjs studio', run.id)
      break
    }
    case 'demo':
    case 'agent-demo': {
      if (arg) throw new Error('Automatic replay is only for the included fictional clip')
      const run = await prepare(command === 'agent-demo')
      const proof = read(run.proof)
      const approval = approve(run, proof.cutSha, 'fixture-test')
      console.log('Automated fixture approval • Ed25519 fingerprint', approval.fingerprint)
      const mutation = challenge(run, proof.focus, approval.fingerprint)
      console.log('REJECTED • changed frames', mutation.changed, '• SHA-256', mutation.sha256)
      const receipt = deliver(run, approval.fingerprint)
      console.log('ACCEPTED •', receipt.bytes, 'bytes • SHA-256', receipt.sha256)
      console.log('Inspect with node cli.mjs studio', run.id)
      break
    }
    case 'export': {
      if (!arg || !value) throw new Error('Pass an agent-demo run ID and an empty destination path')
      console.log('Offline replay', exportReplay(runFiles(arg), value))
      break
    }
    case 'verify-replay': {
      if (!arg || !value) throw new Error('Supply a replay folder and its separately saved fingerprint')
      const result = verifyReplay(arg, value, extra)
      console.log(JSON.stringify(result, null, 2))
      break
    }
    case 'verify': {
      if (!arg) throw new Error('Pass a run ID, or a receipt file, video and pinned fingerprint')
      const run = /^[a-f0-9]{12}$/.test(arg) ? runFiles(arg) : null
      const receipt = read(run ? run.receipt : arg)
      if (!run && (!value || !extra)) throw new Error('Supply video and reviewer fingerprint')
      const pin = extra ?? read(run.approval).fingerprint
      const candidate = value || run.delivered
      const result = compare(receipt.approval, candidate, pin)
      if (receipt.sha256 !== receipt.approval.body.proof.cutSha ||
          receipt.bytes !== receipt.approval.body.proof.bytes || receipt.accepted !== true) {
        throw new Error('Receipt disagrees with signed approval')
      }
      if (result.accepted && readFileSync(candidate).length !== receipt.bytes) throw new Error('Size mismatch')
      console.log(JSON.stringify(result, null, 2))
      if (!result.accepted) process.exitCode = 2
      break
    }
    default:
      console.log('ProofCut • node cli.mjs <command>')
      console.log('  doctor                          Check the portable runtime')
      console.log('  studio [run-id]                 Review a cut or create a local demo')
      console.log('  prepare [clip.mp4]              Scan and render locally')
      console.log('  agent [clip.mp4]                Run OpenClaw with an OpenShell editor')
      console.log('  demo | agent-demo               Automated fictional fixture replay')
      console.log('  export <run-id> <new-folder>    Package a recorded agent-demo for offline viewing')
      console.log('  verify <run-id> [candidate]     Check delivery or compare a copy')
      console.log('  verify <receipt> <video> <pin>  Verify with a separately saved fingerprint')
      console.log('  verify-replay <folder> <pin> [frame]  Recheck the recording and optionally change a frame')
      if (command !== 'help' && command !== '--help') process.exitCode = 1
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
