import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRun, prepareLocal, read, reviewState, sample } from '../lib/run.mjs'
import { plan, sampleSha } from '../lib/plan.mjs'
import { checkApproval, checkReview, compare, deliver, receive } from '../lib/release.mjs'
import { changedFrames, hashFile, inspect, verifyCut } from '../lib/media.mjs'
import { studio } from '../lib/studio.mjs'

test('Fictional Snowline review through delivery', { timeout: 240_000 }, async t => {
  const base = mkdtempSync(join(tmpdir(), 'proofcut test '))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const run = createRun(sample, base)
  const proof = await prepareLocal(run)
  const report = read(run.scan)
  await t.test('Every known contact is covered, including the single-frame address', () => {
    assert.equal(proof.sourceSha, sampleSha)
    assert.equal(proof.info.frames, 120)
    assert.equal(proof.hashes.length, 120)
    assert.equal(proof.focus, 62)
    assert.equal(proof.masks.length, 4)
    assert.equal(proof.checks, 343)
    assert.equal(proof.info.audio, true)
    assert.equal(inspect(run.cut, true).audio, false)
    const expected = [
      ['email', 0, 119, 58, 441, 410, 476],
      ['linear-code', 0, 119, 677, 467, 903, 503],
      ['phone', 24, 119, 608, 111, 866, 135],
      ['email', 62, 62, 64, 128, 420, 168]
    ]
    for (const [kind, first, last, x0, y0, x1, y1] of expected) {
      const mask = proof.masks.find(r => r.kind === kind && r.first === first)
      assert.ok(mask, kind + ' at ' + first)
      assert.equal(mask.last, last)
      assert.equal(mask.seen, last - first + 1)
      assert.ok(mask.start <= first && mask.end >= last)
      assert.ok(mask.x <= x0 && mask.y <= y0 && mask.x + mask.w >= x1 && mask.y + mask.h >= y1)
    }
  })
  await t.test('An incomplete or invented edit plan fails closed', () => {
    assert.throws(() => plan(report, { maskIds: ['R1'], spotlight: 'R1' }), /phone and email/)
    assert.throws(() => plan(report, { maskIds: ['R1', 'R3', 'R4'], spotlight: 'R1' }), /ticket/)
    assert.throws(() => plan(report, { maskIds: ['R1', 'R1'], spotlight: 'R1' }), /distinct/)
    assert.throws(() => plan(report, { maskIds: ['R99'], spotlight: 'R99' }), /distinct/)
    assert.throws(() => deliver(run, 'no approval'), /approve/)
  })

  const { server, base: url } = await studio(run)
  const post = (path, data, origin = url) => fetch(url + path, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ digest: proof.cutSha, ...data })
  })
  try {
    await t.test('The reviewer sees original and masked frames and must approve the current digest', async () => {
      const raw = await fetch(url + '/frame/source/62')
      const cut = await fetch(url + '/frame/cut/62')
      assert.equal(cut.headers.get('content-type'), 'image/png')
      assert.notDeepEqual(Buffer.from(await raw.arrayBuffer()), Buffer.from(await cut.arrayBuffer()))
      assert.equal((await fetch(url + '/frame/cut/120')).status, 404)
      assert.equal((await fetch(url + '/download')).status, 404)
      assert.equal((await post('/approve', {}, 'https://other.test')).status, 403)
      assert.equal((await post('/approve', { digest: 'stale' })).status, 409)
      assert.equal((await post('/deliver', {})).status, 409)
      assert.equal(existsSync(run.delivered), false)
      assert.equal((await post('/approve', {})).status, 200)
      assert.equal((await post('/approve', {})).status, 409)
    })
    const envelope = read(run.approval)
    const fingerprint = envelope.fingerprint
    await t.test('The signature binds the exact frame evidence and reviewer key', () => {
      assert.equal(checkApproval(envelope, fingerprint).proof.cutSha, proof.cutSha)
      assert.throws(() => checkApproval(envelope, 'wrong fingerprint'), /mismatch/)
      const tampered = structuredClone(envelope)
      tampered.body.proof.hashes[62] = proof.hashes[0]
      assert.throws(() => checkApproval(tampered, fingerprint), /mismatch/)
      const altered = reviewState(run)
      altered.agent = { summary: 'A different review' }
      assert.throws(() => checkReview(altered), /evidence/)
    })
    await t.test('Altered evidence blocks delivery before the inbox is written', async () => {
      writeFileSync(run.agent, JSON.stringify({ summary: 'Altered tool report' }))
      try {
        assert.equal((await post('/deliver', { fingerprint })).status, 409)
        assert.equal(existsSync(run.receipt), false)
        assert.equal(existsSync(run.delivered), false)
      } finally {
        rmSync(run.agent)
      }
    })
    await t.test('A one-frame edit and a container-only change both fail delivery', async () => {
      assert.equal((await post('/challenge', { frame: 120, fingerprint })).status, 409)
      const challenge = await post('/challenge', { frame: 62, fingerprint })
      assert.equal(challenge.status, 200)
      const { rejection } = await challenge.json()
      assert.deepEqual(rejection.changed, [62])
      assert.deepEqual(rejection.patch, { left: proof.masks[3].x, top: proof.masks[3].y, width: 64, height: 20 })
      assert.equal(rejection.accepted, false)
      assert.deepEqual(changedFrames(run.variant, proof), [62])
      assert.throws(() => verifyCut(run.source, run.variant, proof.masks), /frame 62/)
      assert.equal(existsSync(run.delivered), false)
      const extra = join(run.dir, 'extra.mp4')
      copyFileSync(run.cut, extra)
      appendFileSync(extra, Buffer.from('0000000866726565', 'hex'))
      assert.deepEqual(compare(envelope, extra, fingerprint), { accepted: false, sha256: hashFile(extra), changed: [] })
      assert.equal(receive(run.delivered, readFileSync(extra), envelope, fingerprint).accepted, false)
      assert.equal(existsSync(run.delivered), false)
    })
    await t.test('Concurrent retries deliver a single identical file and receipt', async () => {
      const attempts = await Promise.all([post('/deliver', { fingerprint }), post('/deliver', { fingerprint })])
      assert.deepEqual(attempts.map(r => r.status), [200, 200])
      const receipt = await (await fetch(url + '/receipt')).json()
      assert.equal(receipt.sha256, proof.cutSha)
      assert.equal(receipt.bytes, proof.bytes)
      assert.deepEqual(receipt.approval, envelope)
      const received = await (await fetch(url + '/download')).arrayBuffer()
      assert.deepEqual(Buffer.from(received), readFileSync(run.cut))
      assert.deepEqual(deliver(run, fingerprint), receipt)
      appendFileSync(run.delivered, 'modified')
      assert.throws(() => deliver(run, fingerprint), /inbox/)
      assert.equal((await fetch(url + '/download')).status, 409)
    })
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
