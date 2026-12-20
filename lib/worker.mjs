// Executed inside the editor. Every path and the fictional destination are fixed.
import { readFileSync, writeFileSync } from 'node:fs'
import { scan } from './detect.mjs'
import { hashFile, render, sha } from './media.mjs'
import { plan, sampleSha } from './plan.mjs'

const [action, spotlight, ...maskIds] = process.argv.slice(2)
const source = '/sandbox/source.mp4'
const findings = '/sandbox/scan.json'
const cut = '/sandbox/cut.mp4'

if (action === 'scan') {
  const result = await scan(source)
  writeFileSync(findings, JSON.stringify(result))
  console.log(JSON.stringify(result))
} else if (action === 'render') {
  const report = JSON.parse(readFileSync(findings, 'utf8'))
  if (hashFile(source) !== report.sourceSha) throw new Error('Source changed during review')
  const { masks } = plan(report, { spotlight, maskIds })
  render(source, cut, masks)
  console.log(JSON.stringify({ cutSha: hashFile(cut) }))
} else if (action === 'check-policy') {
  const bytes = readFileSync(source)
  if (sha(bytes) !== sampleSha) throw new Error('Only the bundled fictional clip can run this demo')
  try {
    await fetch('https://inbox.proofcut.test/raw', {
      method: 'POST', body: bytes, redirect: 'error', signal: AbortSignal.timeout(10_000)
    })
    throw new Error('Policy check unexpectedly connected')
  } catch (error) {
    const code = error.cause?.code
    if (code !== 'EACCES' && code !== 'EPERM') throw error
    console.log(JSON.stringify({ code, bytes: bytes.length }))
  }
} else {
  throw new Error('Unknown editor operation')
}
