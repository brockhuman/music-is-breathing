// Serves the game on http://127.0.0.1:8000/ (PORT overrides the port).
// Only index.html and files under src/ are served.

import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const SRC = join(ROOT, 'src') + sep
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
}

function resolveFile(pathname) {
  if (pathname === '/') return join(ROOT, 'index.html')
  let relative
  try {
    relative = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const file = resolve(ROOT, '.' + relative)
  return file === join(ROOT, 'index.html') || file.startsWith(SRC) ? file : null
}

export function createAppServer() {
  return createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    if (pathname === '/favicon.ico') return res.writeHead(204).end()
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
    const file = resolveFile(pathname)
    const type = file && TYPES[extname(file)]
    if (!type) return res.writeHead(404).end('Not found')
    try {
      const body = await readFile(file)
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' })
      res.end(req.method === 'HEAD' ? undefined : body)
    } catch {
      res.writeHead(404).end('Not found')
    }
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8000
  createAppServer().listen(port, '127.0.0.1', () => {
    console.log('Music Is Breathing: open http://127.0.0.1:' + port + '/ in Chrome')
  })
}
