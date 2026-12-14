import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import test from 'node:test'

const tracked = new Set(execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean))

test('relative links in tracked Markdown point to files in the repository', () => {
  for (const file of tracked) {
    if (!file.endsWith('.md')) continue
    const text = readFileSync(file, 'utf8')
    for (const [, target] of text.matchAll(/\]\(([^\s)]+)(?:\s+["'][^)]*["'])?\)/g)) {
      if (/^(?:[a-z]+:|#|\/\/)/i.test(target)) continue
      const path = decodeURIComponent(target.split(/[?#]/)[0])
      const resolved = posix.join(posix.dirname(file), path)
      assert.ok(tracked.has(resolved), file + ' links to an untracked file: ' + target)
    }
  }
})

test('the repository has one owner-only merge policy with deployment off', () => {
  const instructions = readFileSync('AGENTS.md', 'utf8')
  const sections = instructions.split(/^## Merge rules\s*$/gmi)
  assert.equal(sections.length, 2, 'Expected one merge rules section')
  const rules = sections[1].split(/^#{1,2} /m)[0]
  assert.deepEqual(rules.match(/^- who:.*$/gm), ['- who: owner-only'])
  assert.deepEqual(rules.match(/^- deploy-on-merge:.*$/gm), ['- deploy-on-merge: no'])
  assert.match(rules, /^- conditions: .+$/m)
})
