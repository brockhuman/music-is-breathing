import assert from 'node:assert/strict'
import { request } from 'node:http'
import test from 'node:test'
import { createAppServer } from '../play.mjs'

// Raw requests, so paths such as /../package.json reach the server unchanged.
function get(port, path) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('the server serves only the page and src/, on 127.0.0.1', async () => {
  const server = createAppServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  try {
    const page = await get(port, '/')
    assert.equal(page.status, 200)
    assert.match(page.type, /^text\/html/)
    assert.match(page.body, /<link rel="icon" href="data:,">/)

    const main = await get(port, '/src/main.js')
    assert.equal(main.status, 200)
    assert.match(main.type, /^text\/javascript/)

    assert.equal((await get(port, '/favicon.ico')).status, 204)

    for (const path of ['/.git/HEAD', '/AGENTS.md', '/../package.json', '/src/../package.json', '/src/%2e%2e/play.mjs', '/package.json', '/play.mjs']) {
      const { status } = await get(port, path)
      assert.ok(status === 403 || status === 404, path + ' returned ' + status)
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
