import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { hashFile, inspect } from './media.mjs'
import { plan, sampleSha, validateScan } from './plan.mjs'
import { finalize, read, root, save } from './run.mjs'

const policyFile = join(root, 'integration', 'editor.yaml')
const worker = '/opt/proofcut/lib/worker.mjs'
const readOnly = ['/usr', '/etc', '/lib', '/lib64', '/bin', '/opt', '/dev/urandom', '/proc']

function shell(...args) {
  return execFileSync('openshell', ['--color', 'never', ...args], {
    encoding: 'utf8', windowsHide: true, timeout: 300_000, maxBuffer: 4 * 1024 ** 2,
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
}

function operation(run, action, ...args) {
  const output = shell('sandbox', 'exec', '--no-tty', run.name, '--', 'node', worker, action, ...args)
  return JSON.parse(output)
}

export function requireEditorPolicy(current, name) {
  const policy = current.policy
  const writable = policy?.filesystem_policy?.read_write
  const readable = policy?.filesystem_policy?.read_only
  if (current.sandbox !== name || current.status !== 'effective' || !current.hash ||
      policy?.landlock?.compatibility !== 'hard_requirement' ||
      Object.keys(policy.network_policies ?? {}).length ||
      policy.process?.run_as_user !== '1000' || policy.process?.run_as_group !== '1000' ||
      !Array.isArray(readable) || readable.length !== readOnly.length ||
      !readOnly.every(path => readable.includes(path)) ||
      !Array.isArray(writable) || writable.length !== 3 ||
      !writable.includes('/sandbox') || !writable.includes('/tmp') || !writable.includes('/dev/null')) {
    throw new Error('OpenShell did not confirm the required offline, non-root policy')
  }
  return current
}

function effectivePolicy(run) {
  const current = JSON.parse(shell('policy', 'get', run.name, '--full', '-o', 'json'))
  return requireEditorPolicy(current, run.name)
}

export function denialEvent(log) {
  return log.split(/\r?\n/).find(row =>
    row.includes('NET:OPEN') && row.includes('DENIED') &&
    row.includes('-> inbox.proofcut.test:443 ') && row.includes('transparent_tcp_policy_denied'))
}

export function createEditor(run, report) {
  inspect(run.source)
  const version = shell('--version')
  shell('policy', 'lint', policyFile)
  report('Creating ' + run.name + ' with ' + version)
  shell('sandbox', 'create', '--name', run.name, '--from', 'proofcut-editor:1', '--policy',
    policyFile, '--no-auto-providers', '--detach', '--', 'sleep', '1800')
}

export async function agentPreflight(run) {
  if (!existsSync(run.policy)) await stageClip(run)
  checkPolicy(run)
  const { current, denial } = read(run.policy)
  return {
    policy: current.status, networkRules: 0,
    sampleUpload: denial ? 'denied by OpenShell' : 'skipped for user clip'
  }
}

async function stageClip(run) {
  const current = effectivePolicy(run)
  shell('sandbox', 'upload', '--no-git-ignore', run.name, run.source, '/sandbox/source.mp4')
  const evidence = { version: shell('--version'), policySha: hashFile(policyFile), current }
  if (hashFile(run.source) === sampleSha) {
    const refusal = operation(run, 'check-policy')
    if (!['EACCES', 'EPERM'].includes(refusal.code)) throw new Error('Missing upload refusal')
    let line
    for (let attempt = 0; attempt < 15 && !line; attempt++) {
      const log = shell('logs', run.name, '--level', 'debug', '-n', '150')
      line = denialEvent(log)
      if (!line) await pause(800)
    }
    if (!line) throw new Error('No matching OpenShell denial event. Network errors do not count.')
    evidence.denial = { ...refusal, line }
  }
  save(run.policy, evidence)
}

export function retire(run) {
  shell('sandbox', 'delete', run.name)
}

function checkPolicy(run) {
  if (!existsSync(run.policy)) throw new Error('Call proofcut_preflight before scanning')
  if (effectivePolicy(run).hash !== read(run.policy).current.hash) throw new Error('Sandbox policy changed')
}

export function agentScan(run) {
  checkPolicy(run)
  if (!existsSync(run.scan)) {
    const report = operation(run, 'scan')
    checkPolicy(run)
    validateScan(report, hashFile(run.source), inspect(run.source))
    save(run.scan, report)
  }
  const { info, regions } = read(run.scan)
  return {
    frames: info.frames, audioToRemove: info.audio,
    findings: regions.map(({ id, kind, first, last, seen }) => ({ id, kind, first, last, seen }))
  }
}

export function agentRender(run, selection) {
  checkPolicy(run)
  if (!existsSync(run.scan)) throw new Error('Call proofcut_scan before rendering')
  const report = read(run.scan)
  const { masks, spotlight } = plan(report, selection)
  if (!existsSync(run.proof)) {
    const rendered = operation(run, 'render', spotlight, ...masks.map(m => m.id))
    checkPolicy(run)
    shell('sandbox', 'download', run.name, '/sandbox/cut.mp4', run.cut)
    if (hashFile(run.cut) !== rendered.cutSha) throw new Error('Downloaded file differs from the rendered cut')
    finalize(run, selection)
  }
  const proof = read(run.proof)
  if (proof.spotlight !== spotlight || proof.masks.map(m => m.id).join() !== masks.map(m => m.id).join()) {
    throw new Error('A different plan already rendered this run')
  }
  return { status: 'awaiting human review', focusFrame: proof.focus, masks: masks.length, checkedFrames: proof.hashes.length }
}
