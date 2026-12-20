import { mkdtempSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorker, PSM } from 'tesseract.js'
import english from '@tesseract.js-data/eng'
import { decode, frame, hashFile, inspect, previewFrames, validateMasks } from './media.mjs'

function lines(data) {
  const hits = []
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const digits = line.text.replace(/\D/g, '')
        if (/\S+\s*@\s*\S+/.test(line.text)) hits.push({ kind: 'email', ...line.bbox })
        else if (digits.length >= 9 && digits.length <= 16) hits.push({ kind: 'phone', ...line.bbox })
      }
    }
  }
  return hits
}

// Look for runs of thin, high-contrast vertical stripes. This is a review
// candidate, not a barcode reader. No decoded text goes into the evidence.
export function stripeRegion(luma, width, height) {
  let best
  for (let y = 1; y < height - 18; y += 4) {
    let start = 0
    let last = 0
    let edges = 0
    for (let x = 1; x < width; x++) {
      const i = y * width + x
      const contrast = luma[i] - luma[i - 1]
      if (Math.abs(contrast) < 90) continue
      const j = i + width * 16
      if ((luma[j] - luma[j - 1]) * Math.sign(contrast) < 90) continue
      if (x - last > 12) {
        start = x
        edges = 0
      }
      last = x
      edges++
      if (edges < 24) continue
      if (!best) best = { kind: 'linear-code', x0: start, x1: x, y0: y, y1: y + 17 }
      best.x0 = Math.min(best.x0, start)
      best.x1 = Math.max(best.x1, x)
      best.y1 = y + 17
    }
  }
  return best
}

export function track(hitsByFrame, info) {
  const tracks = []
  for (const [i, hits] of hitsByFrame.entries()) {
    for (const hit of hits) {
      const previous = tracks.find(t => t.kind === hit.kind && i - t.last <= 5 &&
        Math.min(t.x1, hit.x1) >= Math.max(t.x0, hit.x0) &&
        Math.min(t.y1, hit.y1) >= Math.max(t.y0, hit.y0))
      if (!previous) {
        tracks.push({ ...hit, first: i, last: i, seen: 1 })
        continue
      }
      previous.x0 = Math.min(previous.x0, hit.x0)
      previous.x1 = Math.max(previous.x1, hit.x1)
      previous.y0 = Math.min(previous.y0, hit.y0)
      previous.y1 = Math.max(previous.y1, hit.y1)
      if (previous.last !== i) previous.seen++
      previous.last = i
    }
  }
  return tracks.map(({ kind, x0, y0, x1, y1, first, last, seen }, i) => {
    const x = Math.max(0, Math.floor(x0 / 2) * 2 - 14)
    const y = Math.max(0, Math.floor(y0 / 2) * 2 - 12)
    const w = Math.min(info.width, Math.ceil(x1 / 2) * 2 + 14) - x
    const h = Math.min(info.height, Math.ceil(y1 / 2) * 2 + 12) - y
    return { id: 'R' + (i + 1), kind, x, y, w, h, first, last, seen,
      start: Math.max(0, first - 2), end: Math.min(info.frames - 1, last + 2) }
  })
}

export async function scan(source, progress = () => {}) {
  const info = inspect(source)
  const sourceSha = hashFile(source)
  const dir = mkdtempSync(join(tmpdir(), 'proofcut-ocr-'))
  try {
    const raw = decode(source, info)
    previewFrames(source, join(dir, '%d.png'), info.frames)
    const hits = new Array(info.frames)
    let next = 0
    let complete = 0
    async function processFrames() {
      const worker = await createWorker('eng', 1, {
        langPath: join(english.langPath, '..', '4.0.0_best_int'), cacheMethod: 'none'
      })
      try {
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '200' })
        while (next < info.frames) {
          const i = next++
          const { data } = await worker.recognize(join(dir, i + '.png'), {}, { blocks: true, text: false })
          const barcode = stripeRegion(frame(raw, info, i), info.width, info.height)
          hits[i] = lines(data)
          if (barcode) hits[i].push(barcode)
          progress(++complete, info.frames)
        }
      } finally {
        await worker.terminate()
      }
    }
    const pool = Math.min(4, availableParallelism(), info.frames)
    const jobs = await Promise.allSettled(Array.from({ length: pool }, processFrames))
    const failure = jobs.find(job => job.status === 'rejected')
    if (failure) throw failure.reason
    const regions = track(hits, info)
    if (!regions.length) throw new Error('No candidates found. Manual review required.')
    validateMasks(regions, info)
    if (hashFile(source) !== sourceSha) throw new Error('Source changed during scan')
    return { info, sourceSha, regions }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
