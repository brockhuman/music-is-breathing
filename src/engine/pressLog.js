// One row per press: when it happened, which lane button, which part it went to,
// how far from the note it landed, and what the engine decided.
export const PRESS_LOG_COLUMNS = ['songTimeMs', 'button', 'part', 'timingErrorMs', 'result']

function cell(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000)
  const text = String(value)
  return /[",\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}

export function pressLogToCsv(rows) {
  const lines = [PRESS_LOG_COLUMNS.join(',')]
  for (const row of rows) lines.push(PRESS_LOG_COLUMNS.map((column) => cell(row[column])).join(','))
  return lines.join('\n') + '\n'
}
