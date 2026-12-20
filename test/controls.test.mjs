import assert from 'node:assert/strict'
import test from 'node:test'
import { stripeRegion, track } from '../lib/detect.mjs'
import { validateMasks } from '../lib/media.mjs'
import { denialEvent, requireEditorPolicy } from '../lib/openshell.mjs'
import { plan, validateScan } from '../lib/plan.mjs'
import { runFiles } from '../lib/run.mjs'
import plugin from '../integration/plugin/index.mjs'

const info = { width: 100, height: 54, frames: 12, rate: '24/1' }
const hit = { kind: 'email', x0: 1, x1: 51, y0: 3, y1: 25 }

test('Tracks tolerate short gaps, count unique frames and clip padding at the edges', () => {
  const sequence = Array.from({ length: info.frames }, () => [])
  sequence[0] = [hit, hit]
  sequence[4] = [{ ...hit, x1: 57 }]
  sequence[11] = [{ ...hit, x1: 99, y1: 53 }]
  const regions = track(sequence, info)
  assert.equal(regions.length, 2)
  assert.deepEqual(regions[0], {
    id: 'R1', kind: 'email', x: 0, y: 0, w: 72, h: 38, seen: 2, first: 0, last: 4, start: 0, end: 6
  })
  assert.equal(regions[1].end, 11)
  assert.equal(regions[1].w, info.width)
  assert.equal(regions[1].h, info.height)
  validateMasks(regions, info)
  const report = { regions, info, sourceSha: 'original' }
  validateScan(report, 'original', info)
  assert.throws(() => validateScan(report, 'other', info), /different input/)
  assert.throws(() => validateScan(report, 'original', { ...info, frames: 13 }), /different input/)
  for (const change of [{ x: 1 }, { h: 0 }, { end: 12 }, { start: -1 }, { w: 102 }]) {
    assert.throws(() => validateMasks([{ ...regions[0], ...change }], info), /geometry/)
  }
})

test('For other clips the model must still cover codes and pick a shortest exposure', () => {
  const scan = { sourceSha: 'other', regions: [
    { id: 'R1', kind: 'email', first: 0, seen: 7 },
    { id: 'R2', kind: 'linear-code', first: 2, seen: 2 },
    { id: 'R3', kind: 'phone', first: 4, seen: 2 }
  ] }
  assert.throws(() => plan(scan, { maskIds: ['R1', 'R3'], spotlight: 'R3' }), /ticket/)
  const maskIds = ['R1', 'R2', 'R3']
  assert.throws(() => plan(scan, { maskIds, spotlight: 'R1' }), /smallest/)
  assert.equal(plan(scan, { maskIds, spotlight: 'R2' }).focus, 2)
  assert.equal(plan(scan, { maskIds, spotlight: 'R3' }).focus, 4)
})

test('Only a vertically persistent stripe pattern qualifies as a code candidate', () => {
  const pixels = Buffer.alloc(100 * 54)
  for (let i = 0; i < 100; i++) pixels[100 + i] = 255 * (i % 2)
  assert.equal(stripeRegion(pixels, 100, 54), undefined)
  pixels.copy(pixels, 1700, 100, 200)
  assert.equal(stripeRegion(pixels, 100, 54).kind, 'linear-code')
})

test('An effective policy binds the active sandbox, limited work directories, user and offline network', () => {
  const name = 'cut-123456789abc'
  const current = {
    sandbox: name, status: 'effective', hash: 'policy-hash',
    policy: {
      process: { run_as_group: '1000', run_as_user: '1000' },
      filesystem_policy: {
        read_write: ['/sandbox', '/tmp', '/dev/null'],
        read_only: ['/usr', '/etc', '/lib', '/lib64', '/bin', '/opt', '/dev/urandom', '/proc']
      },
      landlock: { compatibility: 'hard_requirement' }
    }
  }
  assert.equal(requireEditorPolicy(current, name), current)
  assert.throws(() => requireEditorPolicy(current, 'different'))
  assert.throws(() => requireEditorPolicy({ ...current, status: 'pending' }, name))
  for (const change of [
    { process: { run_as_user: '0', run_as_group: '0' } },
    { landlock: { compatibility: 'best_effort' } },
    { network_policies: { rule: {} } },
    { filesystem_policy: { ...current.policy.filesystem_policy, read_write: ['/'] } },
    { filesystem_policy: { ...current.policy.filesystem_policy, read_only: ['/'] } }
  ]) {
    assert.throws(() => requireEditorPolicy({ ...current, policy: { ...current.policy, ...change } }, name))
  }
})

test('Only the matching OpenShell network denial counts as evidence', () => {
  const event = 'NET:OPEN [MED] DENIED /usr/local/bin/node(78) -> inbox.proofcut.test:443 [reason:transparent_tcp_policy_denied]'
  assert.equal(denialEvent('start\r\n' + event + '\r\nend'), event)
  for (const other of ['EACCES', 'DNS failure', event.replace('443', '4430'),
    event.replace('DENIED', 'ALLOWED'), event.replace('inbox.', 'other.'), event.replace('NET:OPEN', 'FILE')]) {
    assert.equal(denialEvent(other), undefined)
  }
})

test('The OpenClaw plugin can only check policy, scan and propose edits', () => {
  const tools = []
  plugin.register({ registerTool(tool) { tools.push(tool) } })
  assert.deepEqual(tools.map(tool => tool.name), ['proofcut_preflight', 'proofcut_scan', 'proofcut_render'])
  for (const tool of tools) assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(Object.keys(tools[2].parameters.properties), ['maskIds', 'spotlight'])
  assert.throws(() => runFiles('../elsewhere'))
})
