import { createServer } from 'node:http'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { hashFile, previewFrames, sha } from './media.mjs'
import { approve, challenge, checkReview, deliver } from './release.mjs'
import { root, reviewState } from './run.mjs'
import { sampleSha } from './plan.mjs'

const web = join(root, 'web')
const fonts = join(root, 'node_modules')
const assets = {
  '/': ['text/html; charset=utf-8', join(web, 'index.html')],
  '/studio.css': ['text/css; charset=utf-8', join(web, 'studio.css')],
  '/review.mjs': ['text/javascript; charset=utf-8', join(web, 'review.mjs')],
  '/sans.woff2': ['font/woff2', join(fonts, '@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2')],
  '/mono.woff2': ['font/woff2', join(fonts, '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2')]
}

async function body(req) {
  let input = ''
  req.setEncoding('utf8')
  for await (const part of req) {
    input += part
    if (input.length > 1024) throw new Error('Unexpected request size')
  }
  return JSON.parse(input)
}

export async function studio(run, port = 0) {
  const initial = reviewState(run)
  checkReview(initial)
  const { proof } = initial
  if (initial.receipt && hashFile(run.delivered) !== proof.cutSha) throw new Error('Inbox has changed')
  if (initial.rejection && hashFile(run.variant) !== initial.rejection.sha256) throw new Error('Edited copy has changed')
  const checked = () => hashFile(run.cut) === proof.cutSha && hashFile(run.source) === proof.sourceSha
  if (!checked()) throw new Error('Reviewed material has changed. Prepare a fresh run.')
  const cache = mkdtempSync(join(run.dir, 'frames-'))
  const cleanup = () => rmSync(cache, { recursive: true, force: true })
  function extract(name, path) {
    previewFrames(path, join(cache, name + '-%d.png'), proof.info.frames)
  }
  try {
    extract('source', run.source)
    extract('cut', run.cut)
    if (initial.rejection) extract('variant', run.variant)
    if (!checked()) throw new Error('Input changed while generating previews')
  } catch (error) {
    cleanup()
    throw error
  }

  let base
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    function send(status, type, data) {
      res.writeHead(status, { 'Content-Type': type })
      res.end(data)
    }
    function json(status, data) {
      send(status, 'application/json', JSON.stringify(data))
    }
    function state() {
      const current = reviewState(run)
      checkReview(current)
      json(200, { ...current, fixture: proof.sourceSha === sampleSha })
    }
    try {
      if (req.headers.host !== new URL(base).host || (req.headers.origin && req.headers.origin !== base)) {
        return json(403, { error: 'Local access only' })
      }
      if (req.method === 'GET') {
        if (Object.hasOwn(assets, req.url)) {
          const [type, path] = assets[req.url]
          return send(200, type, readFileSync(path))
        }
        if (req.url === '/state') return state()
        const match = req.url.match(/^\/frame\/(source|cut|variant)\/(\d{1,3})$/)
        if (match && Number(match[2]) < proof.info.frames) {
          const png = join(cache, match[1] + '-' + Number(match[2]) + '.png')
          if (existsSync(png)) return send(200, 'image/png', readFileSync(png))
        }
        if (existsSync(run.receipt) && ['/receipt', '/download'].includes(req.url)) {
          const video = req.url === '/download'
          const data = readFileSync(video ? run.delivered : run.receipt)
          if (video && sha(data) !== proof.cutSha) throw new Error('Inbox has changed')
          if (!video) checkReview({ ...reviewState(run), receipt: JSON.parse(data) })
          res.setHeader('Content-Disposition', 'attachment; filename="proofcut-' + run.id + (video ? '.mp4"' : '.json"'))
          return send(200, video ? 'video/mp4' : 'application/json', data)
        }
      }
      if (req.method === 'POST' && ['/approve', '/challenge', '/deliver'].includes(req.url)) {
        if (req.headers.origin !== base || req.headers['content-type'] !== 'application/json') {
          return json(403, { error: 'Use the local review page' })
        }
        const { digest, frame, fingerprint } = await body(req)
        if (digest !== proof.cutSha || !checked()) throw new Error('Stale review. Open a fresh cut.')
        if (req.url === '/approve') approve(run, digest)
        if (req.url === '/challenge') {
          challenge(run, frame, fingerprint)
          extract('variant', run.variant)
        }
        if (req.url === '/deliver') deliver(run, fingerprint)
        return state()
      }
      json(404, { error: 'Missing resource' })
    } catch (error) {
      json(409, { error: error.code === 'EEXIST' ? 'Already approved. Refresh to resume.' : error.message })
    }
  })
  server.once('close', cleanup)
  server.listen(port, '127.0.0.1')
  try {
    await once(server, 'listening')
    base = 'http://127.0.0.1:' + server.address().port
    return { server, base }
  } catch (error) {
    cleanup()
    throw error
  }
}
