const byId = id => document.getElementById(id)
const stage = byId('stage')
const canvas = byId('screen')
const ctx = canvas.getContext('2d', { alpha: false })
const views = [...document.querySelectorAll('[data-mode]:is(button)')]
const slider = byId('seek')
const wipe = byId('wipe')
const images = new Map()
const replay = window.PROOFCUT_RECORD
const short = value => value.slice(0, 10) + '…' + value.slice(-8)
const label = { email: 'Email address', phone: 'Phone number', 'linear-code': 'Ticket barcode' }
const glyph = { email: '@', phone: '+1', 'linear-code': 'ıΙıΙ' }
let state
let activeId
let index
let playback = null
let replaySignatureVerified = false
let mode = 'compare'
let revision = 0
let busy = false

function clock(seconds) {
  const mins = String(Math.floor(seconds / 60)).padStart(2, '0')
  const rest = (seconds % 60).toFixed(3).padStart(6, '0')
  return mins + ':' + rest
}

function loadFrame(name, i) {
  if (replay && name === 'variant' && !state.rejection.changed.includes(i)) name = 'cut'
  const key = replay ? './frames/' + name + '-' + i + '.jpg' : '/frame/' + name + '/' + i
  if (images.has(key)) return images.get(key)
  const img = new Image()
  img.src = key
  const ready = img.decode().then(() => img)
  images.set(key, ready)
  if (images.size > 24) images.delete(images.keys().next().value)
  return ready
}

async function draw() {
  const token = ++revision
  const sides = mode === 'compare' ? ['cut', 'source'] : [mode]
  try {
    const [base, source] = await Promise.all(sides.map(s => loadFrame(s, index)))
    if (token !== revision) return
    ctx.drawImage(base, 0, 0)
    const edit = state.rejection
    if (mode === 'variant' && edit?.patch && edit.changed.includes(index)) {
      const { left, top, width, height } = edit.patch
      ctx.save()
      ctx.strokeStyle = '#ff9a7b'
      ctx.lineWidth = 3
      ctx.strokeRect(left - 4, top - 4, width + 8, height + 8)
      ctx.restore()
    }
    if (source) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, canvas.width * Number(wipe.value) / 100, canvas.height)
      ctx.clip()
      ctx.drawImage(source, 0, 0)
      ctx.restore()
    }
    const { frames, fps } = state.proof.info
    byId('frame').textContent = 'F' + index + ' / ' + (frames - 1)
    byId('clock').textContent = clock(index / fps)
    byId('playhead').style.left = ((index + .5) / frames) * 100 + '%'
    slider.value = index
    slider.setAttribute('aria-valuetext', 'Frame ' + index)
    if (playback && index + 1 < frames) {
      for (const side of sides) loadFrame(side, index + 1).catch(() => {})
    }
  } catch {
    if (token !== revision) return
    pause()
    byId('issue').textContent = 'Frame unavailable. Reopen this review before approving.'
    byId('approve').disabled = true
  }
}

function seek(i) {
  index = Math.max(0, Math.min(i, state.proof.info.frames - 1))
  return draw()
}

function setMode(next) {
  if (next === 'variant' && state.rejection) {
    pause()
    index = state.rejection.changed[0]
  }
  mode = next
  stage.dataset.mode = mode
  for (const button of views) button.setAttribute('aria-pressed', String(button.dataset.mode === mode))
  draw()
}

function pause() {
  playback = null
  byId('play').classList.remove('playing')
  byId('play').setAttribute('aria-label', 'Play')
}

function togglePlayback() {
  if (playback) return pause()
  const { frames, fps } = state.proof.info
  let next = index >= frames - 1 ? 0 : index
  let due = performance.now()
  playback = tick
  byId('play').classList.add('playing')
  byId('play').setAttribute('aria-label', 'Pause')
  async function tick(now) {
    if (playback !== tick) return
    if (now >= due) {
      // A slow decoder should slow the review down, never skip the exposure.
      if (next !== index) await seek(next)
      if (playback !== tick) return
      if (next === frames - 1) return pause()
      next++
      due = Math.max(now, due + 1000 / fps)
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

function element(tag, text, className) {
  const node = document.createElement(tag)
  node.textContent = text
  if (className) node.className = className
  return node
}

function selectRegion(region) {
  pause()
  activeId = region.id
  for (const button of document.querySelectorAll('.region')) {
    button.setAttribute('aria-pressed', String(button.dataset.id === activeId))
  }
  for (const lane of document.querySelectorAll('.lane')) lane.classList.toggle('active', lane.dataset.id === activeId)
  seek(region.first)
}

function regions() {
  const { masks, spotlight, info } = state.proof
  const focus = masks.find(r => r.id === spotlight)
  byId('count').textContent = masks.length + ' regions'
  const actor = state.agent ? 'OpenClaw' : 'Local scan'
  const duration = Math.round(1000 * focus.seen / info.fps * 10) / 10
  byId('guidance').textContent = actor + ' flagged frame ' + focus.first + '. ' +
    (focus.seen === 1 ? 'This detail appeared for just ' + duration + ' ms.' : 'Drag the divider to check the masks.')
  for (const region of [focus, ...masks.filter(r => r !== focus)]) {
    const button = element('button', '', 'region')
    button.dataset.id = region.id
    const range = 'F' + region.first + (region.first === region.last ? '' : ' – ' + region.last)
    const names = element('span', '')
    names.append(element('strong', label[region.kind]), element('small', range))
    const duration = region.seen === 1 ? '1 frame' : (region.seen / info.fps).toFixed(1) + ' s'
    button.append(element('span', glyph[region.kind], 'symbol'), names, element('span', duration, 'duration'))
    button.onclick = () => selectRegion(region)
    byId('regions').append(button)
    const lane = element('div', '', 'lane')
    lane.dataset.id = region.id
    const bar = element('i', '')
    bar.style.left = region.start * 100 / info.frames + '%'
    bar.style.width = (region.end - region.start + 1) * 100 / info.frames + '%'
    lane.append(bar)
    byId('lanes').append(lane)
  }
  byId('focus').onclick = () => selectRegion(focus)
  selectRegion(focus)
}

function evidence() {
  pause()
  const { agent, policy, proof, approval, receipt, rejection, scan } = state
  const details = byId('details')
  details.replaceChildren()
  function group(title, lines) {
    details.append(element('h3', title), element('pre', lines.join('\n')))
  }
  if (policy) {
    const { current, denial } = policy
    group('NVIDIA OpenShell · ' + current.sandbox, [
      policy.version + ' · ' + current.status,
      'Landlock ' + current.policy.landlock.compatibility,
      'Network rules ' + Object.keys(current.policy.network_policies ?? {}).length,
      'User ' + current.policy.process.run_as_user + ' · Writable ' + current.policy.filesystem_policy.read_write.join(', '),
      '', ...(denial ? ['Fictional upload · ' + denial.bytes.toLocaleString() + ' bytes · ' + denial.code, denial.line]
        : ['Fixture-only upload test skipped for this clip.']),
      '', 'Policy hash ' + current.hash
    ])
  }
  if (agent) {
    const calls = agent.tools.map(tool => {
      if (!tool.result) return JSON.stringify(tool)
      const elapsed = (Date.parse(tool.finished) - Date.parse(tool.started)) / 1000
      const lines = [tool.name + ' · ' + elapsed.toFixed(1) + ' s']
      if (tool.maskIds) lines.push('Mask ' + tool.maskIds.join(', ') + ' · Spotlight ' + tool.spotlight)
      if (tool.result.findings) {
        for (const r of tool.result.findings) lines.push(r.id + '  ' + r.kind + '  F' + r.first + '–' + r.last + '  × ' + r.seen)
      } else lines.push(JSON.stringify(tool.result))
      return lines.join('\n')
    })
    group(agent.version + ' · ' + agent.model, [calls.join('\n\n'), '', agent.summary])
  }
  group('Pixel verification', [
    proof.hashes.length + ' decoded frames · ' + proof.checks + ' region checks',
    'Output has one video stream. Source audio and tags removed.',
    ...proof.masks.map(r => r.id + '  ' + r.kind + '  F' + r.start + '–' + r.end + '  ' + r.w + '×' + r.h + ' at ' + r.x + ', ' + r.y),
    'Unselected candidates ' + (scan.regions.length - proof.masks.length),
    '', 'Frame ' + index + ' · SHA-256', proof.hashes[index],
    '', 'Source · SHA-256', proof.sourceSha,
    '', 'Cut · SHA-256', proof.cutSha
  ])
  if (approval) {
    const lines = [approval.body.mode, approval.body.approvedAt, 'Public key fingerprint', approval.fingerprint]
    if (replay) lines.push('', replaySignatureVerified ? 'Signature verified in this browser.' : 'Use the CLI to verify the signature.')
    group('Ed25519 approval', lines)
  }
  if (rejection) {
    const patch = rejection.patch
    const lines = [rejection.sha256]
    if (patch) lines.push('Demo edit ' + patch.width + ' × ' + patch.height + ' at ' + patch.left + ', ' + patch.top)
    group('Rejected copy · frame ' + rejection.changed.join(', '), lines)
  }
  if (receipt) group('Local mock inbox', [receipt.bytes.toLocaleString() + ' bytes', receipt.sha256])
  byId('drawer').showModal()
}

function release() {
  const { approval, rejection, receipt, proof } = state
  if (approval?.body.mode === 'fixture-test') byId('eyebrow').textContent = 'Recorded demo  /  Automated approval'
  const status = byId('status')
  status.replaceChildren()
  if (rejection) status.append(element('em', 'Copy rejected · F' + rejection.changed.join(', ')))
  if (receipt) {
    status.append(element('strong', 'Delivered · exact match'))
    status.append(element('span', receipt.bytes.toLocaleString() + ' bytes in the mock inbox'))
  } else if (approval) {
    status.append(element('strong', 'Approved · ready to send'))
  } else {
    status.textContent = 'Check the full cut before approving.'
  }
  byId('digest').textContent = short(proof.cutSha)
  byId('digest').title = proof.cutSha
  byId('approve').hidden = Boolean(approval)
  byId('deliver').hidden = !approval || Boolean(receipt)
  byId('challenge').hidden = !approval || Boolean(rejection) || Boolean(receipt)
  byId('downloads').hidden = !receipt
  views.find(v => v.dataset.mode === 'variant').hidden = !rejection
  if (replay) {
    byId('downloads').hidden = true
    byId('file-test').hidden = false
    byId('candidate').onchange = compareFile
  }
}

async function digestHex(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
}

async function verifyReplayApproval() {
  const { approval, agent, policy, scan, proof, receipt } = state
  if (!receipt?.accepted || receipt.sha256 !== proof.cutSha || receipt.bytes !== proof.bytes ||
      JSON.stringify(receipt.approval) !== JSON.stringify(approval)) {
    throw new Error('Delivery receipt and approval disagree.')
  }
  if (!window.crypto?.subtle) return false
  const bytes = base64 => Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  const data = value => new TextEncoder().encode(value)
  const key = bytes(approval.publicKey)
  const evidence = await digestHex(data(JSON.stringify({ scan, agent, policy })))
  if (approval.fingerprint !== await digestHex(key) || approval.body.run !== state.id ||
      JSON.stringify(approval.body.proof) !== JSON.stringify(proof) ||
      (approval.body.evidenceSha && approval.body.evidenceSha !== evidence)) {
    throw new Error('Approval and recorded evidence disagree.')
  }
  try {
    const publicKey = await crypto.subtle.importKey('spki', key, 'Ed25519', false, ['verify'])
    const signed = data('proofcut/approval/v1\n' + JSON.stringify(approval.body))
    if (!await crypto.subtle.verify('Ed25519', publicKey, bytes(approval.signature), signed)) {
      throw new Error('Invalid approval signature.')
    }
    return true
  } catch (error) {
    if (error.name === 'NotSupportedError') return false
    throw error
  }
}

async function compareFile(event) {
  const file = event.target.files[0]
  if (!file) return
  const output = byId('comparison')
  const picker = event.target
  picker.disabled = true
  delete output.dataset.match
  output.textContent = 'Checking locally…'
  try {
    if (file.size > 80 * 1024 ** 2) throw new Error('Choose a clip up to 80 MiB.')
    if (!window.crypto?.subtle) throw new Error('Use a modern browser or the CLI verifier.')
    const digest = await digestHex(await file.arrayBuffer())
    const matches = digest === state.proof.cutSha && file.size === state.proof.bytes
    output.dataset.match = String(matches)
    if (matches) {
      pause()
      output.textContent = replaySignatureVerified ? 'Exact SHA-256 match · Ed25519 signature verified' :
        'Exact SHA-256 match · Use the CLI to verify the signature.'
      setMode('cut')
    } else if (digest === state.rejection.sha256) {
      output.textContent = 'Rejected · recorded one-frame edit at F' + state.rejection.changed[0]
      setMode('variant')
    } else {
      output.textContent = 'Rejected · different SHA-256. Use the CLI to locate changed frames.'
    }
  } catch (error) {
    output.dataset.match = 'false'
    output.textContent = error.message
  } finally {
    picker.disabled = false
    picker.value = ''
  }
}

async function submit(action) {
  if (busy) return
  pause()
  busy = true
  byId('issue').textContent = ''
  const buttons = document.querySelectorAll('.release button')
  for (const button of buttons) button.disabled = true
  const target = byId(action)
  const original = [...target.childNodes]
  const selected = index
  target.textContent = 'Checking bytes…'
  try {
    const response = await fetch('/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ digest: state.proof.cutSha, fingerprint: state.approval?.fingerprint, frame: selected })
    })
    const json = await response.json()
    if (!response.ok) throw new Error(json.error)
    state = json
    release()
    setMode(action === 'challenge' ? 'variant' : 'cut')
  } catch (error) {
    byId('issue').textContent = error.message
  } finally {
    busy = false
    target.replaceChildren(...original)
    for (const button of buttons) button.disabled = false
  }
}

async function init() {
  state = replay || await (await fetch('/state')).json()
  if (replay) replaySignatureVerified = await verifyReplayApproval()
  const { agent, fixture, policy, proof } = state
  const { width, height, frames, fps } = proof.info
  canvas.width = width
  canvas.height = height
  stage.style.setProperty('--ratio', String(width / height))
  slider.max = frames - 1
  byId('engine').textContent = agent ? 'OpenClaw  /  ' + agent.model : 'Local OCR'
  byId('eyebrow').textContent = fixture ? 'Fictional recording  /  Privacy review' : 'Local recording  /  Privacy review'
  byId('filename').textContent = fixture ? 'Snowline Express' : 'Recording ' + state.id
  byId('media-info').textContent = width + ' × ' + height + '   ·   ' + fps.toFixed(2).replace(/\.00$/, '') + ' fps   ·   ' + frames + ' frames'
  byId('duration').textContent = clock(frames / fps).slice(0, 5)
  byId('stats-text').textContent = frames + ' frames verified   ·   ' + proof.checks + ' mask checks   ·   Video only'
  byId('log').textContent = policy?.denial ? 'OpenShell blocked raw upload ↗' : 'View verification ↗'
  byId('notice').hidden = true
  for (const id of ['title', 'workspace', 'stats']) byId(id).hidden = false
  for (const button of views) button.onclick = () => setMode(button.dataset.mode)
  for (const id of ['approve', 'challenge', 'deliver']) byId(id).onclick = () => submit(id)
  byId('log').onclick = byId('evidence').onclick = evidence
  byId('close').onclick = () => byId('drawer').close()
  byId('prev').onclick = () => { pause(); seek(index - 1) }
  byId('next').onclick = () => { pause(); seek(index + 1) }
  byId('play').onclick = togglePlayback
  slider.oninput = () => { pause(); seek(Number(slider.value)) }
  wipe.oninput = () => {
    stage.style.setProperty('--wipe', wipe.value + '%')
    draw()
  }
  document.onkeydown = event => {
    if (byId('drawer').open || event.target.matches('input, a') || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.code === 'Space' && !event.target.matches('button')) {
      event.preventDefault()
      togglePlayback()
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      pause()
      seek(index + (event.key === 'ArrowRight' ? 1 : -1))
    }
  }
  regions()
  release()
}

init().catch(error => { byId('notice').textContent = error.message })
