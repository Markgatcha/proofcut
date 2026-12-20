import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

const maxDecoded = 224 * 1024 ** 2
const maxInput = 80 * 1024 ** 2
const input = path => ['-protocol_whitelist', 'file,pipe', '-f', 'mov', '-i', resolve(path)]
const clean = ['-an', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1']
const lossless = ['-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-qp', '0',
  '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-f', 'mp4']

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export const hashFile = path => sha(readFileSync(path))

export function ffmpeg(args, stdin) {
  return execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-v', 'error', '-xerror', '-y', ...args], {
    input: stdin, windowsHide: true, maxBuffer: maxDecoded, timeout: 120_000,
    stdio: ['pipe', 'pipe', 'pipe']
  })
}

let frameSync
export function frameSyncArgs() {
  if (!frameSync) {
    const help = execFileSync('ffmpeg', ['-hide_banner', '-h', 'full'], {
      encoding: 'utf8', maxBuffer: 16 * 1024 ** 2, timeout: 20_000,
      stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true
    })
    frameSync = help.includes('-fps_mode') ? ['-fps_mode', 'passthrough'] : ['-vsync', 'passthrough']
  }
  return frameSync
}

export function inspect(path, rendered = false, sizeLimit = rendered ? maxDecoded : maxInput) {
  const size = statSync(path).size
  if (!size || size > sizeLimit) throw new Error('Clip exceeds size limit or is empty')
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-of', 'json', '-show_streams', '-show_format', '-show_chapters', ...input(path)
  ], { timeout: 20_000, windowsHide: true }))
  const video = probe.streams.find(s => s.codec_type === 'video')
  if (!video || video.disposition.attached_pic || video.side_data_list?.some(s => s.rotation)) {
    throw new Error('Choose an upright screen recording with a video track')
  }
  const { width, height, avg_frame_rate: rate, nb_frames } = video
  const frames = Number(nb_frames)
  const [num, den] = rate.split('/').map(Number)
  const fps = num / den
  const stride = width * height * 3 / 2
  if (video.pix_fmt !== 'yuv420p' || width % 2 || height % 2 || width > 1920 || height > 1920 ||
      !Number.isInteger(frames) || frames < 1 || frames > 480 || stride * frames > maxDecoded ||
      !(fps >= 1 && fps <= 60) || video.r_frame_rate !== rate) {
    throw new Error('Use a short constant-rate yuv420p MP4 within the documented limits')
  }
  if (rendered) {
    const allowed = new Set(['major_brand', 'minor_version', 'compatible_brands', 'encoder',
      'language', 'handler_name', 'vendor_id'])
    const tags = { ...probe.format.tags, ...video.tags }
    if (probe.streams.length !== 1 || probe.chapters.length || video.codec_name !== 'h264' ||
        Object.keys(tags).some(key => !allowed.has(key))) {
      throw new Error('Expected one H.264 track without source metadata or chapters')
    }
  }
  return { width, height, rate, fps, frames, stride, audio: probe.streams.some(s => s.codec_type === 'audio') }
}

export function decode(path, info) {
  const raw = ffmpeg([...input(path), '-map', '0:v:0', ...frameSyncArgs(),
    '-frames:v', String(info.frames + 1), '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1'])
  if (raw.length !== info.stride * info.frames) throw new Error('Decoded frame count disagrees with MP4 index')
  return raw
}

export function frame(raw, info, index) {
  if (!Number.isInteger(index) || index < 0 || index >= info.frames) throw new Error('Invalid frame index')
  return raw.subarray(index * info.stride, (index + 1) * info.stride)
}

export function encode(raw, info, target) {
  ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', info.width + 'x' + info.height,
    '-framerate', info.rate, '-i', 'pipe:0', ...clean, ...lossless, resolve(target)], raw)
}

export function render(source, target, masks) {
  const filters = masks.map(m =>
    `drawbox=x=${m.x}:y=${m.y}:w=${m.w}:h=${m.h}:color=black:t=fill:enable='between(n,${m.start},${m.end})'`)
  ffmpeg([...input(source), '-map', '0:v:0', ...clean, '-vf', filters.join(','),
    ...frameSyncArgs(), ...lossless, resolve(target)])
}

// This verifier paints raw planes independently of the FFmpeg drawbox renderer.
// Chroma is subsampled 2:1 on both axes. All mask edges are even.
function paintExpected(bytes, info, mask) {
  const pixels = info.width * info.height
  for (const [offset, divisor, value] of [[0, 1, 16], [pixels, 2, 128], [pixels * 5 / 4, 2, 128]]) {
    for (let y = mask.y; y < mask.y + mask.h; y += divisor) {
      const start = offset + (y / divisor) * (info.width / divisor) + mask.x / divisor
      bytes.fill(value, start, start + mask.w / divisor)
    }
  }
}

export function validateMasks(masks, info) {
  if (!Array.isArray(masks) || !masks.length || masks.length > 96) throw new Error('Expected 1–96 masks')
  for (const { x, y, w, h, start, end } of masks) {
    if (![x, y, w, h, start, end].every(Number.isSafeInteger) || [x, y, w, h].some(n => n % 2) ||
        x < 0 || y < 0 || w < 2 || h < 2 || x + w > info.width || y + h > info.height ||
        start < 0 || start > end || end >= info.frames) throw new Error('Invalid mask geometry or frame range')
  }
}

export function verifyCut(source, cut, masks) {
  const info = inspect(source)
  const out = inspect(cut, true)
  validateMasks(masks, info)
  for (const key of ['width', 'height', 'rate', 'frames']) {
    if (info[key] !== out[key]) throw new Error('Timeline mismatch on ' + key)
  }
  const before = decode(source, info)
  const after = decode(cut, out)
  const hashes = []
  let checks = 0
  for (let i = 0; i < info.frames; i++) {
    const expected = frame(before, info, i)
    for (const mask of masks) {
      if (i < mask.start || i > mask.end) continue
      paintExpected(expected, info, mask)
      checks++
    }
    const actual = frame(after, info, i)
    if (!actual.equals(expected)) throw new Error('Pixel verification failed at frame ' + i)
    hashes.push(sha(actual))
  }
  return { info, masks, checks, hashes, sourceSha: hashFile(source), cutSha: hashFile(cut), bytes: statSync(cut).size }
}

export function changedFrames(path, proof) {
  const info = inspect(path, false, maxDecoded)
  if (['width', 'height', 'frames', 'rate'].some(key => info[key] !== proof.info[key])) {
    throw new Error('Cannot align different timelines')
  }
  const decoded = decode(path, info)
  return proof.hashes.flatMap((hash, i) => hash === sha(frame(decoded, info, i)) ? [] : [i])
}

export function makeVariant(cut, target, proof, index) {
  const raw = decode(cut, proof.info)
  const bytes = frame(raw, proof.info, index)
  // Edit just a small patch of luma, without reintroducing any source text.
  const mask = proof.masks.find(m => m.id === proof.spotlight && m.first === index)
    ?? proof.masks.find(m => m.start <= index && m.end >= index)
  const left = mask?.x ?? 0
  const top = mask?.y ?? 0
  const width = Math.min(64, mask?.w ?? proof.info.width)
  const height = Math.min(20, mask?.h ?? proof.info.height)
  for (let y = top; y < top + height; y++) {
    const start = y * proof.info.width + left
    for (let x = 0; x < width; x++) bytes[start + x] ^= 127
  }
  encode(raw, proof.info, target)
  const changed = changedFrames(target, proof)
  if (changed.length !== 1 || changed[0] !== index) throw new Error('Single-frame replay failed')
  return { changed, sha256: hashFile(target), patch: { left, top, width, height } }
}

export function previewFrames(path, pattern, count) {
  ffmpeg([...input(path), '-map', '0:v:0', ...frameSyncArgs(), '-frames:v', String(count),
    '-start_number', '0', '-threads', '3', '-compression_level', '2', pattern])
}
