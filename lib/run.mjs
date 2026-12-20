import { randomBytes, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hashFile, inspect, render, verifyCut } from './media.mjs'
import { localPlan, plan, validateScan } from './plan.mjs'

export const root = resolve(import.meta.dirname, '..')
export const sample = join(root, 'samples', 'snowline.mp4')
export const runs = join(root, '.proofcut')
export const read = path => JSON.parse(readFileSync(path, 'utf8'))

// Publish only complete data and never replace an earlier approval or receipt.
export function publish(path, bytes) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx' })
  try {
    linkSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function save(path, value) {
  publish(path, JSON.stringify(value, null, 2) + '\n')
}

export function runFiles(id, base = runs) {
  if (!/^[a-f0-9]{12}$/.test(id)) throw new Error('Expected a 12-character run ID')
  const dir = join(base, id)
  return {
    id, dir, name: 'cut-' + id,
    source: join(dir, 'source.mp4'), cut: join(dir, 'cut.mp4'),
    scan: join(dir, 'scan.json'), proof: join(dir, 'proof.json'),
    policy: join(dir, 'policy.json'), agent: join(dir, 'agent.json'),
    tools: join(dir, 'tools.jsonl'),
    approval: join(dir, 'approval.json'), variant: join(dir, 'variant.mp4'),
    rejection: join(dir, 'rejection.json'), inbox: join(dir, 'mock-inbox'),
    delivered: join(dir, 'mock-inbox', 'reviewed.mp4'), receipt: join(dir, 'receipt.json')
  }
}

export function createRun(source = sample, base) {
  const run = runFiles(randomBytes(6).toString('hex'), base)
  mkdirSync(run.dir, { recursive: true, mode: 0o700 })
  copyFileSync(source, run.source)
  return run
}

export function finalize(run, selection) {
  const report = read(run.scan)
  validateScan(report, hashFile(run.source), inspect(run.source))
  const { masks, spotlight, focus } = plan(report, selection)
  const proof = verifyCut(run.source, run.cut, masks)
  if (report.sourceSha !== proof.sourceSha) throw new Error('Source changed after scan')
  const ready = { ...proof, spotlight, focus }
  save(run.proof, ready)
  return ready
}

export async function prepareLocal(run, progress) {
  const { scan } = await import('./detect.mjs')
  const report = await scan(run.source, progress)
  save(run.scan, report)
  const selection = localPlan(report)
  const { masks } = plan(report, selection)
  render(run.source, run.cut, masks)
  return finalize(run, selection)
}

export function reviewState(run) {
  const optional = path => existsSync(path) ? read(path) : null
  return {
    id: run.id, proof: read(run.proof), scan: read(run.scan),
    policy: optional(run.policy), agent: optional(run.agent),
    approval: optional(run.approval), rejection: optional(run.rejection), receipt: optional(run.receipt)
  }
}
