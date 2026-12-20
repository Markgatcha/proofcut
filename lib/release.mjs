import { createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { changedFrames, hashFile, makeVariant, sha, verifyCut } from './media.mjs'
import { publish, read, reviewState, save } from './run.mjs'
import { plan, sampleSha, validateScan } from './plan.mjs'

const payload = body => Buffer.from('proofcut/approval/v1\n' + JSON.stringify(body))

function evidenceDigest({ scan, agent, policy }) {
  return sha(JSON.stringify({ scan, agent, policy }))
}

export function checkReview(state) {
  const { proof, scan, approval, receipt } = state
  validateScan(scan, proof.sourceSha, proof.info)
  const selection = plan(scan, { maskIds: proof.masks.map(mask => mask.id), spotlight: proof.spotlight })
  if (selection.focus !== proof.focus || !isDeepStrictEqual(selection.masks, proof.masks)) {
    throw new Error('Review no longer matches the detected regions')
  }
  if (approval) {
    const body = checkApproval(approval, approval.fingerprint)
    if (body.run !== state.id || !isDeepStrictEqual(proof, body.proof) ||
        (body.evidenceSha && body.evidenceSha !== evidenceDigest(state))) {
      throw new Error('Review evidence differs from the signed approval')
    }
  }
  if (receipt && (!approval || receipt.sha256 !== proof.cutSha || !receipt.accepted ||
      receipt.bytes !== proof.bytes || !isDeepStrictEqual(receipt.approval, approval))) {
    throw new Error('Receipt disagrees with the signed approval')
  }
}

export function approve(run, expectedDigest, mode = 'reviewer') {
  const state = reviewState(run)
  checkReview(state)
  const { proof } = state
  if (proof.cutSha !== expectedDigest) throw new Error('Review digest is stale')
  if (mode === 'fixture-test' && proof.sourceSha !== sampleSha) throw new Error('Test approval is for the fixture only')
  if (!['reviewer', 'fixture-test'].includes(mode)) throw new Error('Unknown approval mode')
  const { spotlight, focus, ...claimed } = proof
  const checked = verifyCut(run.source, run.cut, proof.masks)
  if (!isDeepStrictEqual(checked, claimed)) throw new Error('Clip or evidence changed during review')
  const body = { run: run.id, mode, approvedAt: new Date().toISOString(), proof, evidenceSha: evidenceDigest(state) }
  // One review, one ephemeral key. Only the public half is serialized.
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({ type: 'spki', format: 'der' })
  const envelope = {
    body, publicKey: key.toString('base64'), fingerprint: sha(key),
    signature: sign(null, payload(body), privateKey).toString('base64')
  }
  save(run.approval, envelope)
  return envelope
}

export function checkApproval(envelope, fingerprint) {
  const key = Buffer.from(envelope.publicKey, 'base64')
  const publicKey = createPublicKey({ key, type: 'spki', format: 'der' })
  if (publicKey.asymmetricKeyType !== 'ed25519' || sha(key) !== fingerprint ||
      envelope.fingerprint !== fingerprint ||
      !verify(null, payload(envelope.body), publicKey, Buffer.from(envelope.signature, 'base64'))) {
    throw new Error('Approval signature or public key mismatch')
  }
  return envelope.body
}

export function compare(envelope, path, fingerprint) {
  const { proof } = checkApproval(envelope, fingerprint)
  const sha256 = hashFile(path)
  if (sha256 === proof.cutSha) return { accepted: true, sha256, changed: [] }
  try {
    return { accepted: false, sha256, changed: changedFrames(path, proof) }
  } catch {
    return { accepted: false, sha256, changed: null }
  }
}

// This local receiver gets only the candidate buffer and approval record.
// A single byte snapshot closes the gap between digest comparison and writing.
export function receive(inboxFile, bytes, envelope, fingerprint) {
  const { proof } = checkApproval(envelope, fingerprint)
  const sha256 = sha(bytes)
  if (sha256 !== proof.cutSha || bytes.length !== proof.bytes) {
    return { accepted: false, sha256 }
  }
  if (!existsSync(inboxFile)) {
    try {
      publish(inboxFile, bytes)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  if (hashFile(inboxFile) !== sha256) throw new Error('Existing inbox file differs from approved bytes')
  return { accepted: true, sha256, bytes: bytes.length }
}

function approvedRun(run, fingerprint) {
  if (!existsSync(run.approval)) throw new Error('Review and approve the cut first')
  const state = reviewState(run)
  checkReview(state)
  if (state.approval.fingerprint !== fingerprint) throw new Error('Approval public key mismatch')
  return state.approval
}

export function challenge(run, index, fingerprint) {
  const envelope = approvedRun(run, fingerprint)
  if (existsSync(run.rejection)) throw new Error('Challenge already recorded')
  const proof = envelope.body.proof
  if (hashFile(run.cut) !== proof.cutSha) throw new Error('Cut changed after approval')
  const variant = makeVariant(run.cut, run.variant, proof, index)
  const refusal = receive(run.delivered, readFileSync(run.variant), envelope, fingerprint)
  if (refusal.accepted || refusal.sha256 !== variant.sha256) throw new Error('Changed cut passed the receiver')
  const evidence = { ...refusal, changed: variant.changed, patch: variant.patch }
  save(run.rejection, evidence)
  return evidence
}

export function deliver(run, fingerprint) {
  const envelope = approvedRun(run, fingerprint)
  mkdirSync(run.inbox, { recursive: true, mode: 0o700 })
  const result = receive(run.delivered, readFileSync(run.cut), envelope, fingerprint)
  if (!result.accepted) throw new Error('Candidate does not match the approved SHA-256')
  if (!existsSync(run.receipt)) {
    const receipt = { ...result, approval: envelope, deliveredAt: new Date().toISOString() }
    try {
      save(run.receipt, receipt)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  const receipt = read(run.receipt)
  if (receipt.sha256 !== result.sha256 || receipt.accepted !== true || receipt.bytes !== result.bytes ||
      !isDeepStrictEqual(receipt.approval, envelope)) {
    throw new Error('Existing receipt mismatch')
  }
  return receipt
}
