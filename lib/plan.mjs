import { validateMasks } from './media.mjs'

export const sampleSha = 'b2cf954caa5b7893f8a9a227c6099157ed3bdd879241f8e83785d988021f24c9'

export function validateScan(scan, sourceSha, info) {
  if (scan.sourceSha !== sourceSha || scan.info.frames !== info.frames ||
      scan.info.width !== info.width || scan.info.height !== info.height || scan.info.rate !== info.rate) {
    throw new Error('Scan belongs to a different input')
  }
  validateMasks(scan.regions, info)
  for (const [i, region] of scan.regions.entries()) {
    const { id, kind, seen, first, last, start, end } = region
    if (id !== 'R' + (i + 1) || !['email', 'phone', 'linear-code'].includes(kind) ||
        ![first, last, seen].every(Number.isInteger) || seen < 1 || seen > last - first + 1 ||
        first < start || last > end) throw new Error('Malformed detection record')
  }
}

export function plan(scan, { maskIds, spotlight }) {
  const ids = new Set(maskIds)
  const masks = scan.regions.filter(r => ids.has(r.id))
  if (!Array.isArray(maskIds) || masks.length !== maskIds.length || !masks.length) {
    throw new Error('Select distinct IDs from the scan')
  }
  if (scan.regions.some(r => r.kind !== 'linear-code' && !ids.has(r.id))) {
    throw new Error('All detected phone and email regions must be covered')
  }
  if (masks.length !== scan.regions.length) {
    throw new Error('All detected ticket code regions must be covered')
  }
  const focus = masks.find(r => r.id === spotlight)
  if (!focus) throw new Error('Choose a selected region for the review spotlight')
  if (masks.some(region => region.seen < focus.seen)) {
    throw new Error('Choose a spotlight with the smallest seen count')
  }
  return { masks, spotlight, focus: focus.first }
}

export function localPlan(scan) {
  const shortest = scan.regions.reduce((a, b) => a.seen <= b.seen ? a : b)
  return { maskIds: scan.regions.map(r => r.id), spotlight: shortest.id }
}
