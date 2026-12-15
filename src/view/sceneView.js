// The 3D scene, drawn on a 2D canvas: a dusk sky with a breathing sun, four
// highways of light around the player (one per part), notes rushing in, and
// the overlays drawn on top (compass, timing meter, prompts, floating text).
// It reads engine state and events; it never changes the game.

import { config } from '../config.js'
import { BAR_MS, BEAT_MS, PHRASE_MS, PLAYABLE_PARTS, SECTION_MS, SECTIONS, SONG_MS, notesBetween, phraseNotes } from '../engine/chart.js'

const PART_STYLE = [
  { name: 'Drums', color: '#ff6f61' },
  { name: 'Bass', color: '#3fd6c6' },
  { name: 'Keys', color: '#ffcd5a' },
  { name: 'Lead', color: '#c4a3ff' },
]
const hexRgb = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16))
const RGB = PART_STYLE.map((p) => hexRgb(p.color))
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`
const mix = (a, b, t) => a.map((v, k) => Math.round(v + (b[k] - v) * t))
// Offline-safe font stacks (no web fonts).
const DISPLAY_FONT = '"Avenir Next", "Segoe UI", system-ui, sans-serif'
const TEXT_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
const QUARTER_TURN = Math.PI / 2

// World units: camera distance from the centre, height and pitch (radians), near
// clip plane, hit-line radius, highway length, half width, and lane spacing.
const CAM_DIST = 1.0
const CAM_HEIGHT = 1.85
const CAM_PITCH = 0.2
const NEAR = 0.12
const HIT_R = 3.4
const HW_LEN = 40
const HW_HALF = 1.75
const LANE_W = 1.12

export function createSceneView(canvas) {
  const g = canvas.getContext('2d')
  let width = 0
  let height = 0
  let dpr = 1
  let focal = 1
  let cx = 0
  let cy = 0
  let vignette = null
  let shx = 0
  let shy = 0
  const cam = {}

  // Animation state.
  let yaw = 0
  let yawTarget = 0
  let demoSel = 0
  let shake = 0
  let redFlash = 0
  let alive = 0
  let lastMs = -1e9
  let banner = null
  let tutorial = 0
  let offsetTipShown = false
  let capturedTipAt = 0
  const capFlash = [0, 0, 0, 0]
  const padLight = PLAYABLE_PARTS.map(() => [0, 0, 0, 0])
  const particles = []
  const texts = []
  const rings = []
  const meterMarks = []
  const recentErrors = []

  const glows = RGB.concat([[255, 255, 255]]).map((c) => {
    const sprite = document.createElement('canvas')
    sprite.width = sprite.height = 64
    const x = sprite.getContext('2d')
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32)
    gr.addColorStop(0, rgba(c, 0.9))
    gr.addColorStop(0.35, rgba(c, 0.35))
    gr.addColorStop(1, rgba(c, 0))
    x.fillStyle = gr
    x.fillRect(0, 0, 64, 64)
    return sprite
  })

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1)
    width = innerWidth
    height = innerHeight
    canvas.width = width * dpr
    canvas.height = height * dpr
    focal = Math.min(height, width * 0.85)
    cx = width / 2
    cy = height * 0.5
    vignette = document.createElement('canvas')
    vignette.width = width
    vignette.height = height
    const v = vignette.getContext('2d')
    const gr = v.createRadialGradient(cx, height * 0.5, Math.min(width, height) * 0.35, cx, height * 0.5, Math.max(width, height) * 0.8)
    gr.addColorStop(0, 'rgba(0,0,0,0)')
    gr.addColorStop(1, 'rgba(2,6,12,.65)')
    v.fillStyle = gr
    v.fillRect(0, 0, width, height)
  }

  // ---- Projection ----
  function setCamera() {
    const s = Math.sin(yaw)
    const c = Math.cos(yaw)
    Object.assign(cam, { fx: s, fz: c, rx: c, rz: -s, x: -s * CAM_DIST, z: -c * CAM_DIST, cp: Math.cos(CAM_PITCH), sp: Math.sin(CAM_PITCH) })
  }
  // World point to camera space [right, up, depth].
  function toCamera(x, y, z) {
    const dx = x - cam.x
    const dy = y - CAM_HEIGHT
    const dz = z - cam.z
    const right = dx * cam.rx + dz * cam.rz
    const ahead = dx * cam.fx + dz * cam.fz
    return [right, ahead * cam.sp + dy * cam.cp, ahead * cam.cp - dy * cam.sp]
  }
  const screen = (p) => [cx + (p[0] / p[2]) * focal + shx, cy - (p[1] / p[2]) * focal + shy]
  // A point on highway i: r along it, l across it, h above the ground.
  function onHighway(i, r, l, h) {
    const a = i * QUARTER_TURN
    const s = Math.sin(a)
    const c = Math.cos(a)
    return toCamera(s * r + c * l, h, c * r - s * l)
  }
  function clipNear(points) {
    const out = []
    for (let k = 0; k < points.length; k++) {
      const A = points[k]
      const B = points[(k + 1) % points.length]
      const ai = A[2] > NEAR
      if (ai) out.push(A)
      if (ai !== B[2] > NEAR) {
        const u = (NEAR - A[2]) / (B[2] - A[2])
        out.push([A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, NEAR])
      }
    }
    return out
  }
  function polygon(points) {
    const q = clipNear(points)
    if (q.length < 3) return false
    g.beginPath()
    q.forEach((p, k) => {
      const s = screen(p)
      if (k) g.lineTo(s[0], s[1])
      else g.moveTo(s[0], s[1])
    })
    g.closePath()
    return true
  }
  function segment(A, B) {
    if (A[2] < NEAR && B[2] < NEAR) return
    const cut = (P, Q) => {
      const u = (NEAR - P[2]) / (Q[2] - P[2])
      return [P[0] + (Q[0] - P[0]) * u, P[1] + (Q[1] - P[1]) * u, NEAR]
    }
    if (A[2] < NEAR) A = cut(A, B)
    else if (B[2] < NEAR) B = cut(B, A)
    const a = screen(A)
    const b = screen(B)
    g.moveTo(a[0], a[1])
    g.lineTo(b[0], b[1])
  }
  const padScreen = (i, lane) => screen(onHighway(i, HIT_R, (lane - 2) * LANE_W, 0.05))

  function burst(x, y, c, count, speed) {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2
      const v = (60 + Math.random() * 260) * speed
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6 - 120 * speed, life: 1, c, s: 2 + Math.random() * 3 })
    }
  }
  function say(s, x, y, color, size, lifeMs, extra = {}) {
    texts.push({ s, x, y, c: color, t: performance.now(), z: size, life: lifeMs, ...extra })
  }

  // ---- Part states ----
  const selectedIndex = (state) => (state ? PLAYABLE_PARTS.indexOf(state.selected) : demoSel)
  // cap: alive, sel: the part you face, idle: the rest.
  function highwayState(state, i) {
    if (!state) return i === demoSel ? 'sel' : 'idle'
    if (state.parts[PLAYABLE_PARTS[i]].status === 'captured') return 'cap'
    return i === selectedIndex(state) ? 'sel' : 'idle'
  }
  const nextUncaptured = (state) => [1, 3, 2].find((d) => state.parts[PLAYABLE_PARTS[(selectedIndex(state) + d) % 4]].status !== 'captured')

  // ---- Drawing ----
  function drawSky(ms, horizon, pulse) {
    const top = mix([8, 18, 32], [22, 40, 70], alive)
    const mid = mix([28, 44, 70], [70, 70, 118], alive)
    const hor = mix([120, 72, 96], [255, 150, 112], alive * 0.8 + pulse * 0.15)
    const sky = g.createLinearGradient(0, 0, 0, horizon)
    sky.addColorStop(0, rgba(top, 1))
    sky.addColorStop(0.6, rgba(mid, 1))
    sky.addColorStop(1, rgba(hor, 1))
    g.fillStyle = sky
    g.fillRect(0, 0, width, horizon + 2)
    for (let k = 0; k < 90; k++) {
      const az = (k * 2.399) % (Math.PI * 2)
      const el = ((k * 7.31) % 1) * 0.55 + 0.08
      let d = az - yaw
      d = Math.atan2(Math.sin(d), Math.cos(d))
      if (Math.abs(d) > 1.2) continue
      const x = cx + Math.tan(d) * focal
      const y = horizon - el * horizon * 1.4
      if (y < 0) continue
      g.fillStyle = `rgba(255,240,230,${(0.25 + (0.5 * ((k * 13) % 7)) / 7) * (1 - alive * 0.5) * (0.7 + 0.3 * Math.sin(ms / 400 + k))})`
      g.fillRect(x, y, 1.6, 1.6)
    }
    // The breathing sun swells over each phrase and kicks on the beat.
    const breath = 0.5 - 0.5 * Math.cos(((((ms % PHRASE_MS) + PHRASE_MS) % PHRASE_MS) / PHRASE_MS) * Math.PI * 2)
    const R = focal * (0.15 + 0.025 * breath + 0.012 * pulse)
    const sy = horizon + R * 0.2
    g.globalCompositeOperation = 'lighter'
    const halo = g.createRadialGradient(cx, sy, R * 0.5, cx, sy, R * 3.2)
    halo.addColorStop(0, `rgba(255,150,110,${0.25 + alive * 0.25})`)
    halo.addColorStop(1, 'rgba(255,120,90,0)')
    g.fillStyle = halo
    g.fillRect(cx - R * 3.2, sy - R * 3.2, R * 6.4, R * 6.4)
    g.globalCompositeOperation = 'source-over'
    const sun = g.createLinearGradient(0, sy - R, 0, sy + R)
    sun.addColorStop(0, '#ffe6b8')
    sun.addColorStop(0.6, '#ff9e74')
    sun.addColorStop(1, '#f2687a')
    g.fillStyle = sun
    g.beginPath()
    g.arc(cx, sy, R, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = rgba(hor, 0.9)
    for (let k = 0; k < 4; k++) g.fillRect(cx - R, sy + R * (0.15 + k * 0.2), R * 2, R * (0.03 + k * 0.025))
    // Hills turn with you.
    for (const [amp, col, phase] of [[0.05, [30, 38, 66], 0], [0.03, [18, 26, 46], 1.7]]) {
      g.fillStyle = rgba(mix(col, [60, 50, 80], alive * 0.5), 1)
      g.beginPath()
      g.moveTo(0, horizon + 2)
      for (let x = 0; x <= width + 8; x += 8) {
        const az = yaw + Math.atan2(x - cx, focal) + phase
        const h = (amp + 0.022 * Math.sin(3 * az) + 0.016 * Math.sin(7 * az + 1) + 0.008 * Math.sin(17 * az + 2)) * height
        g.lineTo(x, horizon - Math.max(0, h))
      }
      g.lineTo(width, horizon + 2)
      g.closePath()
      g.fill()
    }
    const ground = g.createLinearGradient(0, horizon, 0, height)
    ground.addColorStop(0, rgba(mix([22, 30, 48], [40, 34, 60], alive), 1))
    ground.addColorStop(1, '#060c14')
    g.fillStyle = ground
    g.fillRect(0, horizon, width, height - horizon)
  }

  function drawRipples(ms) {
    g.lineWidth = 1.5
    for (let b = Math.floor(ms / BEAT_MS) - 3; b <= Math.floor(ms / BEAT_MS); b++) {
      const age = (ms - b * BEAT_MS) / (BEAT_MS * 4)
      if (age < 0 || age > 1) continue
      const r = 1 + age * 22
      g.strokeStyle = `rgba(255,214,190,${(1 - age) * (0.14 + 0.3 * alive)})`
      g.beginPath()
      for (let k = 0; k <= 64; k++) {
        const a0 = (k / 64) * Math.PI * 2
        const a1 = ((k + 1) / 64) * Math.PI * 2
        segment(toCamera(Math.sin(a0) * r, 0, Math.cos(a0) * r), toCamera(Math.sin(a1) * r, 0, Math.cos(a1) * r))
      }
      g.stroke()
    }
  }

  function drawHighway(i, state, ms, lookAheadMs, offsetMs) {
    const st = highwayState(state, i)
    const col = RGB[i]
    const capPulse = st === 'cap' ? 0.5 + 0.5 * Math.exp(-(((ms % BEAT_MS) + BEAT_MS) % BEAT_MS) / 140) : 0
    const base = { idle: 0.07, sel: 0.14, cap: 0.16 + capPulse * 0.1 }[st] + capFlash[i] * 0.3
    // The surface flushes red for a moment after a mistake.
    const stumble = state ? Math.max(0, 1 - (ms - offsetMs - state.parts[PLAYABLE_PARTS[i]].lostAtMs) / 400) : 0
    const N = 9
    const rr = (k) => HIT_R - 0.6 + (HW_LEN + 0.6) * (k / N) ** 1.5
    for (let k = 0; k < N; k++) {
      if (!polygon([onHighway(i, rr(k), -HW_HALF, 0), onHighway(i, rr(k), HW_HALF, 0), onHighway(i, rr(k + 1), HW_HALF, 0), onHighway(i, rr(k + 1), -HW_HALF, 0)])) continue
      g.fillStyle = rgba(stumble > 0 ? mix(col, [255, 60, 70], stumble) : col, (base + stumble * 0.15) * (1 - (k / N) * 0.85))
      g.fill()
    }
    const edgeA = { idle: 0.35, sel: 0.9, cap: 0.85 }[st]
    for (const [l, a, w] of [[-HW_HALF, edgeA, 2.2], [HW_HALF, edgeA, 2.2], [-LANE_W / 2, edgeA * 0.3, 1], [LANE_W / 2, edgeA * 0.3, 1]]) {
      g.lineWidth = w
      for (let k = 0; k < N; k++) {
        g.strokeStyle = rgba(st === 'cap' ? mix(col, [255, 255, 255], 0.3) : col, a * (1 - k / N))
        g.beginPath()
        segment(onHighway(i, rr(k), l, 0), onHighway(i, rr(k + 1), l, 0))
        g.stroke()
      }
    }
    // Beat lines and phrase gates rush toward you.
    const along = (dt) => HIT_R + (dt / lookAheadMs) * HW_LEN
    for (let b = Math.ceil(ms / BEAT_MS); b * BEAT_MS < ms + lookAheadMs; b++) {
      const t = b * BEAT_MS
      const r = along(t - ms)
      const f = 1 - (t - ms) / lookAheadMs
      const isBar = t % BAR_MS === 0
      g.strokeStyle = rgba(col, (isBar ? 0.55 : 0.22) * f * (st === 'idle' ? 0.6 : 1))
      g.lineWidth = isBar ? 2 : 1
      g.beginPath()
      segment(onHighway(i, r, -HW_HALF, 0), onHighway(i, r, HW_HALF, 0))
      g.stroke()
      if (t % PHRASE_MS === 0 && t >= 0 && t <= SONG_MS) {
        g.strokeStyle = rgba(mix(col, [255, 255, 255], 0.45), 0.75 * f * (st === 'idle' ? 0.5 : 1))
        g.lineWidth = 2.5
        g.beginPath()
        const R = HW_HALF * 1.12
        for (let k = 0; k < 16; k++) {
          const a0 = (Math.PI * k) / 16
          const a1 = (Math.PI * (k + 1)) / 16
          segment(onHighway(i, r, -Math.cos(a0) * R, Math.sin(a0) * R * 0.85), onHighway(i, r, -Math.cos(a1) * R, Math.sin(a1) * R * 0.85))
        }
        g.stroke()
      }
    }
    // Hit line, pads, and a beam of light up the lane when a pad fires.
    const sel = i === selectedIndex(state)
    g.strokeStyle = rgba(mix(col, [255, 255, 255], 0.5), sel ? 0.9 : 0.35)
    g.lineWidth = sel ? 3 : 1.5
    g.beginPath()
    segment(onHighway(i, HIT_R, -HW_HALF, 0.02), onHighway(i, HIT_R, HW_HALF, 0.02))
    g.stroke()
    for (let lane = 1; lane <= 3; lane++) {
      const p = onHighway(i, HIT_R, (lane - 2) * LANE_W, 0.03)
      if (p[2] < NEAR * 3) continue
      const s = screen(p)
      const rx = (0.3 / p[2]) * focal
      const light = padLight[i][lane]
      g.lineWidth = 2
      g.strokeStyle = rgba(col, sel ? 0.85 : 0.3)
      g.beginPath()
      g.ellipse(s[0], s[1], rx, rx * 0.42, 0, 0, Math.PI * 2)
      g.stroke()
      if (light > 0.01) {
        g.globalCompositeOperation = 'lighter'
        g.globalAlpha = light
        g.drawImage(glows[i], s[0] - rx * 2.6, s[1] - rx * 2.6, rx * 5.2, rx * 5.2)
        g.fillStyle = rgba(mix(col, [255, 255, 255], 0.6), 0.8)
        g.beginPath()
        g.ellipse(s[0], s[1], rx * 0.9, rx * 0.38, 0, 0, Math.PI * 2)
        g.fill()
        const top = screen(onHighway(i, HIT_R + 7 * light, (lane - 2) * LANE_W, 0))
        const beam = g.createLinearGradient(s[0], s[1], top[0], top[1])
        beam.addColorStop(0, rgba(col, 0.5))
        beam.addColorStop(1, rgba(col, 0))
        g.strokeStyle = beam
        g.lineWidth = rx * 0.9
        g.beginPath()
        g.moveTo(s[0], s[1])
        g.lineTo(top[0], top[1])
        g.stroke()
        g.globalAlpha = 1
        g.globalCompositeOperation = 'source-over'
      }
    }
  }

  function collectNotes(i, state, ms, lookAheadMs, hitWindowMs, list) {
    const st = highwayState(state, i)
    const from = state ? state.parts[PLAYABLE_PARTS[i]].availableFromMs : -1e9
    for (const n of notesBetween(PLAYABLE_PARTS[i], ms - 260, ms + lookAheadMs)) {
      if (state && n.id in state.hitNotes) continue
      const dt = n.timeMs - ms
      if (st === 'cap' && dt < 0) continue
      const p = onHighway(i, HIT_R + (dt / lookAheadMs) * HW_LEN, (n.lane - 2) * LANE_W, 0.13)
      if (p[2] < 2) continue
      let a = 1
      let glow = true
      let col = RGB[i]
      if (st === 'idle') { a = 0.45; glow = false }
      if (st === 'cap') { a = 0.4; glow = false; col = mix(col, [255, 255, 255], 0.35) }
      if (st === 'sel' && n.timeMs - hitWindowMs < from) { a = 0.35; glow = false } // passing when you turned: not judged
      if (st === 'sel' && dt < -hitWindowMs) { a = Math.max(0, 0.5 + dt / 400); glow = false; col = mix(col, [90, 90, 100], 0.6) }
      list.push({ p, a: a * Math.min(1, (lookAheadMs - dt) / 300), glow, col, i })
    }
  }
  function drawNote(o) {
    const s = screen(o.p)
    const R = (0.3 / o.p[2]) * focal
    g.globalAlpha = o.a
    if (o.glow) {
      g.globalCompositeOperation = 'lighter'
      g.drawImage(glows[o.i], s[0] - R * 2.4, s[1] - R * 2.4, R * 4.8, R * 4.8)
      g.globalCompositeOperation = 'source-over'
    }
    for (const [color, dx, dy, rx, ry] of [
      [rgba(mix(o.col, [0, 0, 0], 0.35), 1), 0, R * 0.18, R, R * 0.5],
      [rgba(o.col, 1), 0, 0, R, R * 0.5],
      [rgba(mix(o.col, [255, 255, 255], 0.7), 0.9), -R * 0.15, -R * 0.12, R * 0.45, R * 0.17],
    ]) {
      g.fillStyle = color
      g.beginPath()
      g.ellipse(s[0] + dx, s[1] + dy, rx, ry, 0, 0, Math.PI * 2)
      g.fill()
    }
    g.globalAlpha = 1
  }

  function drawCompass(state, ms) {
    const X = cx
    const Y = height - 64
    const R = 34
    const sel = selectedIndex(state)
    g.strokeStyle = 'rgba(255,255,255,.18)'
    g.lineWidth = 1.5
    g.beginPath()
    g.arc(X, Y, R, 0, Math.PI * 2)
    g.stroke()
    for (let i = 0; i < 4; i++) {
      const rel = i * QUARTER_TURN - yaw
      const x = X + Math.sin(rel) * R
      const y = Y - Math.cos(rel) * R
      const r = i === sel ? 11 : 8
      if (highwayState(state, i) === 'cap') {
        g.globalCompositeOperation = 'lighter'
        g.drawImage(glows[i], x - 22, y - 22, 44, 44)
        g.globalCompositeOperation = 'source-over'
        g.fillStyle = PART_STYLE[i].color
        g.beginPath()
        g.arc(x, y, r, 0, Math.PI * 2)
        g.fill()
      } else {
        g.fillStyle = 'rgba(8,16,26,.9)'
        g.beginPath()
        g.arc(x, y, r, 0, Math.PI * 2)
        g.fill()
        g.strokeStyle = PART_STYLE[i].color
        g.lineWidth = 2.5
        g.stroke()
      }
    }
    g.fillStyle = '#fff'
    g.beginPath()
    g.moveTo(X, Y - R + 18)
    g.lineTo(X - 6, Y - 2)
    g.lineTo(X + 6, Y - 2)
    g.closePath()
    g.fill()
    // Name under the compass, and one pip per note of this phrase above it.
    const st = highwayState(state, sel)
    g.textAlign = 'center'
    g.fillStyle = PART_STYLE[sel].color
    g.font = `600 14px ${DISPLAY_FONT}`
    g.fillText(PART_STYLE[sel].name + (st === 'cap' ? ' · alive' : ''), X, Y + R + 26)
    if (state && ms >= 0 && ms < SONG_MS && st === 'sel') {
      const phrase = Math.floor(ms / PHRASE_MS)
      const p = state.parts[state.selected]
      const count = phraseNotes(state.selected, phrase).length
      const hit = p.attempts[phrase] ?? 0
      const lost = p.lostPhrase === phrase
      for (let k = 0; k < count; k++) {
        g.fillStyle = lost ? 'rgba(255,110,110,.45)' : k < hit ? PART_STYLE[sel].color : 'rgba(255,255,255,.2)'
        g.beginPath()
        g.arc(X - (count - 1) * 6 + k * 12, Y - R - 16, 3.5, 0, Math.PI * 2)
        g.fill()
      }
    }
  }

  // Glows and labels at the screen edges for the parts to your left and right.
  function drawEdges(state) {
    const sel = selectedIndex(state)
    for (const [side, d] of [[-1, 3], [1, 1]]) {
      const i = (sel + d) % 4
      const cap = highwayState(state, i) === 'cap'
      const w = Math.min(160, width * 0.12)
      const R = height * 0.5
      g.save()
      g.translate(side < 0 ? 0 : width, height * 0.5)
      g.scale(w / R, 1)
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, R)
      gr.addColorStop(0, rgba(RGB[i], cap ? 0.38 : 0.18))
      gr.addColorStop(1, rgba(RGB[i], 0))
      g.fillStyle = gr
      g.fillRect(-R, -R, 2 * R, 2 * R)
      g.restore()
      g.font = `600 14px ${DISPLAY_FONT}`
      g.fillStyle = PART_STYLE[i].color
      g.textAlign = side < 0 ? 'left' : 'right'
      g.fillText((side < 0 ? '◀ ' : '') + PART_STYLE[i].name + (cap ? ' · alive' : '') + (side > 0 ? ' ▶' : ''), side < 0 ? 18 : width - 18, height * 0.5)
    }
    g.textAlign = 'center'
  }

  // Early/late meter: the last few seconds of hits (white) and near misses (red).
  function drawMeter(hitWindowMs) {
    const now = performance.now()
    const live = meterMarks.filter((m) => now - m.t < 4000)
    if (!live.length) return
    const X = cx
    const Y = height - 168
    const w = Math.min(260, width * 0.4)
    const xOf = (e) => X + (Math.max(-1.05, Math.min(1.05, e / hitWindowMs)) * w) / 2
    const perfect = config.perfectWindowMs / hitWindowMs
    g.fillStyle = 'rgba(255,255,255,.08)'
    g.fillRect(X - w / 2, Y - 5, w, 10)
    g.fillStyle = 'rgba(255,255,255,.12)'
    g.fillRect(X - (w / 2) * perfect, Y - 5, w * perfect, 10)
    g.fillStyle = 'rgba(255,255,255,.6)'
    g.fillRect(X - 1, Y - 9, 2, 18)
    for (const m of live) {
      const a = 1 - (now - m.t) / 4000
      g.fillStyle = Math.abs(m.e) > hitWindowMs ? `rgba(255,110,110,${a})` : `rgba(255,255,255,${a * 0.9})`
      g.fillRect(xOf(m.e) - 1.5, Y - 7, 3, 14)
    }
    g.font = `600 12px ${TEXT_FONT}`
    g.fillStyle = 'rgba(255,255,255,.55)'
    g.textAlign = 'right'
    g.fillText('early', X - w / 2 - 8, Y + 4)
    g.textAlign = 'left'
    g.fillText('late', X + w / 2 + 8, Y + 4)
    g.textAlign = 'center'
  }

  function drawPrompts(state, ms) {
    const t = performance.now()
    g.textAlign = 'center'
    if (banner) {
      const age = (t - banner.t) / 2200
      if (age < 1) {
        g.globalAlpha = Math.min(1, age * 6) * Math.min(1, (1 - age) * 3)
        g.fillStyle = '#fff'
        g.font = `700 ${Math.round(Math.min(56, width * 0.08))}px ${DISPLAY_FONT}`
        g.fillText(banner.title, cx, height * 0.22)
        g.font = `600 16px ${TEXT_FONT}`
        g.fillStyle = 'rgba(255,255,255,.75)'
        g.fillText(banner.sub, cx, height * 0.22 + 30)
        g.globalAlpha = 1
      } else banner = null
    }
    if (!state) return
    if (ms < 0) {
      const count = Math.ceil(-ms / BEAT_MS)
      if (count >= 1 && count <= 4) {
        g.fillStyle = 'rgba(255,255,255,.9)'
        g.font = `700 44px ${DISPLAY_FONT}`
        g.fillText(String(count), cx, height * 0.42)
      }
    }
    const sel = selectedIndex(state)
    const st = highwayState(state, sel)
    let msg = ''
    if (st === 'cap') {
      const d = nextUncaptured(state)
      const next = d && PART_STYLE[(sel + d) % 4]
      if (d === 1) msg = `Turn right to ${next.name}  ▶`
      else if (d === 3) msg = `◀  Turn left to ${next.name}`
      else if (d === 2) msg = `Turn either way to ${next.name}`
      else {
        const capturedAt = state.parts[state.selected].capturedAtMs
        const end = (Math.floor(capturedAt / SECTION_MS) + 1) * SECTION_MS
        const seconds = Math.max(0, Math.ceil((end - ms) / 1000))
        msg = end === SONG_MS ? 'Full band · Enjoy the finale' : `Full band · Next section in ${seconds}s`
      }
      if (d) {
        // A pulsing arrow toward the next part.
        const side = d === 3 ? -1 : 1
        const x = side < 0 ? 70 : width - 70
        const y = height * 0.5 + 40
        const k = 16 + 6 * Math.sin(t / 120)
        g.fillStyle = next.color
        g.globalAlpha = 0.9
        g.beginPath()
        g.moveTo(x + side * k * 1.6, y)
        g.lineTo(x - side * k * 0.4, y - k * 1.6)
        g.lineTo(x - side * k * 0.4, y + k * 1.6)
        g.closePath()
        g.fill()
        g.globalAlpha = 1
      }
    } else if (tutorial === 1 && ms < PHRASE_MS * 3) msg = 'Hit J  K  L as the notes cross the line'
    else if (state.parts[state.selected].lostPhrase === Math.floor(ms / PHRASE_MS) && ms % PHRASE_MS < PHRASE_MS - 300) msg = 'Keep playing. A clean next phrase brings it alive'
    else if (tutorial === 1) msg = 'Play every note in one phrase to bring the part alive'
    if (msg) {
      g.font = `600 ${st === 'cap' ? 22 : 18}px ${TEXT_FONT}`
      g.fillStyle = st === 'cap' ? '#fff' : `rgba(255,255,255,${0.65 + 0.35 * Math.sin(t / 180)})`
      g.fillText(msg, cx, height - 130)
    }
  }

  resize()

  return {
    resize,

    /** Start of a song: square the camera to a part and clear effects. Returns the part index faced. */
    reset() {
      yawTarget = Math.round(yaw / QUARTER_TURN) * QUARTER_TURN
      yaw = yawTarget
      for (const list of [texts, particles, rings, meterMarks, recentErrors]) list.length = 0
      offsetTipShown = false
      lastMs = -1e9
      banner = { title: SECTIONS[0].name, sub: 'Section 1 of 4', t: performance.now() }
      tutorial = 1
      return ((Math.round(yawTarget / QUARTER_TURN) % 4) + 4) % 4
    },

    /** A lane button went down while facing part index i. */
    flashPad(i, lane) {
      padLight[i][lane] = Math.max(padLight[i][lane], 0.55)
    },

    /** A press on a part that already plays itself. */
    capturedTip() {
      const now = performance.now()
      if (now - capturedTipAt < 900) return
      capturedTipAt = now
      say('This part plays itself now', cx, height * 0.74, '#fff', 17, 1100)
    },

    applyEvents(events, { hitWindowMs }) {
      for (const e of events) {
        const i = PLAYABLE_PARTS.indexOf(e.part)
        if (e.type === 'hit') {
          const [x, y] = padScreen(i, e.note.lane)
          padLight[i][e.note.lane] = 1
          burst(x, y, RGB[i], 16, 1)
          const perfect = Math.abs(e.errorMs) <= config.perfectWindowMs
          meterMarks.push({ e: e.errorMs, t: performance.now() })
          if (meterMarks.length > 24) meterMarks.shift()
          recentErrors.push(e.errorMs)
          if (recentErrors.length > 20) recentErrors.shift()
          if (!offsetTipShown && recentErrors.length === 20) {
            const mean = recentErrors.reduce((a, b) => a + b, 0) / 20
            if (Math.abs(mean) > 22) {
              offsetTipShown = true
              say(`Your hits land about ${Math.round(Math.abs(mean))} ms ${mean > 0 ? 'late' : 'early'}. Settings › Tap test can fix that`, cx, height * 0.8, '#fff', 16, 4000)
            }
          }
          say(perfect ? 'Perfect' : e.errorMs < 0 ? 'Early' : 'Late', x, y - 40, perfect ? '#fff' : rgba(RGB[i], 1), perfect ? 18 : 15, 450)
        } else if (e.type === 'break') {
          shake = 0.6
          redFlash = 0.6
          const near = e.near
          const why = e.reason === 'miss' ? 'Missed' : !near ? 'No note there' : Math.abs(near.deltaMs) <= hitWindowMs ? 'Wrong key'
            : near.deltaMs < 0 ? `Early by ${-near.deltaMs} ms` : `Late by ${near.deltaMs} ms`
          if (near && Math.abs(near.deltaMs) > hitWindowMs) meterMarks.push({ e: near.deltaMs, t: performance.now() })
          for (let k = texts.length - 1; k >= 0; k--) if (texts[k].reason) texts.splice(k, 1)
          say(why + ' · keep going', cx, height * 0.74, '#ff9b8f', 20, 700, { reason: true })
        } else if (e.type === 'capture') {
          capFlash[i] = 1
          rings.push({ i, t: performance.now() })
          say(PART_STYLE[i].name + ' is alive', cx, height * 0.3, PART_STYLE[i].color, 34, 1600, { big: true })
          if (tutorial === 1) tutorial = 2
        } else if (e.type === 'full') {
          say('The whole band is breathing  +' + config.scoring.fullBand, cx, height * 0.38, '#fff', 30, 2600, { big: true })
          for (let k = 0; k < 4; k++) {
            capFlash[k] = 0.8
            rings.push({ i: k, t: performance.now() + k * 120 })
          }
        } else if (e.type === 'reset') {
          if (e.section < SECTIONS.length) banner = { title: SECTIONS[e.section].name, sub: `Section ${e.section + 1} of 4`, t: performance.now() }
        } else if (e.type === 'turn') {
          yawTarget += e.direction * QUARTER_TURN
          if (tutorial === 2) tutorial = 3
        }
      }
    },

    /**
     * Draw one frame. songMs is the heard song time; state is the engine state,
     * or null on the title screen, which shows an attract demo instead.
     */
    render({ now, dt, songMs, state, hitWindowMs, lookAheadMs, offsetMs }) {
      let ms = songMs
      if (!state) {
        ms = (now * 0.75) % SONG_MS
        const k = Math.floor(now / 3500) % 4
        if (k !== demoSel) {
          demoSel = k
          yawTarget = k * QUARTER_TURN
          if (k === 0) yaw -= Math.PI * 2
        }
      }
      // Camera turn: a fast ease with a slight zoom while turning.
      yaw += (yawTarget - yaw) * (1 - Math.exp(-dt * 24))
      const turning = Math.abs(yawTarget - yaw)
      const captured = state ? PLAYABLE_PARTS.filter((part) => state.parts[part].status === 'captured').length : 1
      alive += (captured / 4 - alive) * (1 - Math.exp(-dt * 2))
      const drumsOn = state ? state.parts.drums.status === 'captured' : true
      const pulse = Math.exp(-(((ms % BEAT_MS) + BEAT_MS) % BEAT_MS) / 120) * (drumsOn ? 1 : 0.35)
      shake *= Math.exp(-dt * 10)
      redFlash *= Math.exp(-dt * 5)
      for (let i = 0; i < 4; i++) {
        capFlash[i] *= Math.exp(-dt * 3)
        for (let l = 1; l <= 3; l++) padLight[i][l] *= Math.exp(-dt * 9)
      }
      shx = (Math.random() - 0.5) * 10 * shake
      shy = (Math.random() - 0.5) * 6 * shake + pulse * (drumsOn && state ? 2 : 0)
      const baseFocal = focal
      focal *= 1 - Math.min(0.08, turning * 0.08)
      setCamera()
      const horizon = cy - focal * Math.tan(CAM_PITCH)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawSky(ms, horizon, pulse)
      drawRipples(ms)
      const order = [0, 1, 2, 3].sort((a, b) => onHighway(b, HIT_R + 6, 0, 0)[2] - onHighway(a, HIT_R + 6, 0, 0)[2])
      for (const i of order) drawHighway(i, state, ms, lookAheadMs, offsetMs)
      const notes = []
      for (const i of order) collectNotes(i, state, ms, lookAheadMs, hitWindowMs, notes)
      notes.sort((a, b) => b.p[2] - a.p[2]).forEach(drawNote)
      // Live parts flash their pads as they play themselves.
      if (state) {
        PLAYABLE_PARTS.forEach((part, i) => {
          if (state.parts[part].status !== 'captured') return
          for (const n of notesBetween(part, lastMs, ms + 1)) {
            if (n.timeMs <= lastMs || n.timeMs > ms) continue
            padLight[i][n.lane] = 1
            const p = onHighway(i, HIT_R, (n.lane - 2) * LANE_W, 0.05)
            if (p[2] > NEAR * 4) {
              const s = screen(p)
              burst(s[0], s[1], RGB[i], 5, 0.5)
            }
          }
        })
      }
      lastMs = ms
      for (let k = rings.length - 1; k >= 0; k--) {
        const age = (performance.now() - rings[k].t) / 900
        if (age < 0) continue
        if (age > 1) {
          rings.splice(k, 1)
          continue
        }
        g.strokeStyle = rgba(RGB[rings[k].i], (1 - age) * 0.9)
        g.lineWidth = 6 * (1 - age) + 1
        g.beginPath()
        g.ellipse(cx, height * 0.62, age * width * 0.6, age * width * 0.6 * 0.3, 0, 0, Math.PI * 2)
        g.stroke()
      }
      g.globalCompositeOperation = 'lighter'
      for (let k = particles.length - 1; k >= 0; k--) {
        const p = particles[k]
        p.life -= dt * 1.8
        if (p.life <= 0) {
          particles.splice(k, 1)
          continue
        }
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.vy += 420 * dt
        g.fillStyle = rgba(p.c, p.life)
        g.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s)
      }
      for (let i = 0; i < 4; i++) {
        if (capFlash[i] > 0.02) {
          g.fillStyle = rgba(RGB[i], capFlash[i] * 0.14)
          g.fillRect(0, 0, width, height)
        }
      }
      g.globalCompositeOperation = 'source-over'
      if (redFlash > 0.02) {
        g.fillStyle = `rgba(120,10,20,${redFlash * 0.22})`
        g.fillRect(0, 0, width, height)
      }
      g.drawImage(vignette, 0, 0, width, height)
      focal = baseFocal
      g.textAlign = 'center'
      for (let k = texts.length - 1; k >= 0; k--) {
        const x = texts[k]
        const age = (performance.now() - x.t) / x.life
        if (age > 1) {
          texts.splice(k, 1)
          continue
        }
        g.globalAlpha = Math.min(1, (1 - age) * 2.5)
        g.font = `${x.big ? 700 : 600} ${x.z * (x.big ? 1 + 0.15 * Math.max(0, 1 - age * 4) : 1)}px ${x.big ? DISPLAY_FONT : TEXT_FONT}`
        g.fillStyle = x.c
        g.fillText(x.s, x.x, x.y - age * 24)
      }
      g.globalAlpha = 1
      if (state) {
        drawEdges(state)
        drawCompass(state, ms)
        drawMeter(hitWindowMs)
        drawPrompts(state, ms)
      }
    },
  }
}
