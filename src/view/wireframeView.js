// A bare wireframe view: the three parts ride a rotating loop, a beat marker
// pulses at the top, and the selected part's three lanes scroll toward a hit line.

import { BEAT_MS, LANES, LOOP_MS, PLAYABLE_PARTS, notesBetween } from '../engine/chart.js'

const LOOP_PARTS = ['backing', ...PLAYABLE_PARTS]
const LANE_GAP = 60 // px between lanes
const BEAT_FLASH_MS = 100

export function createWireframeView(canvas, { turnSpeed, lookAheadMs }) {
  const g = canvas.getContext('2d')

  /** chartMs: song time relative to bar 1; statuses: part -> idle | active | captured | broken. */
  function render({ chartMs, selected, statuses }) {
    const { width, height } = canvas
    const cx = width / 2
    const cy = height / 2
    const radius = Math.min(width, height) * 0.42
    g.clearRect(0, 0, width, height)
    g.strokeStyle = g.fillStyle = '#ddd'
    g.lineWidth = 1
    g.font = '13px ui-monospace, Menlo, monospace'
    g.textAlign = 'center'

    // The loop and the parts riding it.
    g.beginPath()
    g.arc(cx, cy, radius, 0, Math.PI * 2)
    g.stroke()
    const turn = (Math.PI * 2 * turnSpeed * chartMs) / LOOP_MS
    LOOP_PARTS.forEach((part, i) => {
      const angle = turn + (i * Math.PI * 2) / LOOP_PARTS.length - Math.PI / 2
      const x = cx + Math.cos(angle) * radius
      const y = cy + Math.sin(angle) * radius
      g.lineWidth = part === selected ? 3 : 1
      g.beginPath()
      g.arc(x, y, 16, 0, Math.PI * 2)
      g.stroke()
      g.fillText(part + ' ' + (statuses[part] ?? 'full'), x, y + 32)
    })
    g.lineWidth = 1

    // Beat marker: grows for the first moments of each beat.
    const beatPhaseMs = ((chartMs % BEAT_MS) + BEAT_MS) % BEAT_MS
    g.beginPath()
    g.arc(cx, cy - radius - 22, beatPhaseMs < BEAT_FLASH_MS ? 8 : 3, 0, Math.PI * 2)
    g.fill()

    // Lanes of the selected part. Notes fall from the top to the hit line.
    const top = cy - radius * 0.55
    const hitY = cy + radius * 0.45
    for (const lane of LANES) {
      const x = cx + (lane - 2) * LANE_GAP
      g.beginPath()
      g.moveTo(x, top)
      g.lineTo(x, hitY + 16)
      g.stroke()
      g.fillText(String(lane), x, hitY + 32)
    }
    g.beginPath()
    g.moveTo(cx - LANE_GAP * 1.6, hitY)
    g.lineTo(cx + LANE_GAP * 1.6, hitY)
    g.stroke()
    for (const note of notesBetween(selected, chartMs - BEAT_FLASH_MS, chartMs + lookAheadMs)) {
      const y = hitY - ((note.timeMs - chartMs) / lookAheadMs) * (hitY - top)
      g.strokeRect(cx + (note.lane - 2) * LANE_GAP - 18, y - 5, 36, 10)
    }
  }

  return { render }
}
