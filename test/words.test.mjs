import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// Words that testers without a technical background did not understand.
const hard = /\b(?:Baseline|baselines?|[Hh]air conditions?|Condition unknown|Moderate lift|Reasoning|lowest cost|Split slider|[Mm]anual observations?|input tokens?|output tokens?|Provider & model|Encrypted journal|Restore a local backup|Unpin)\b/
// Text in quotes that reads like a sentence or a label, not an ID or a key.
const label = text => /\s/.test(text) || /^[A-Z]/.test(text)

// Not on screen as app text: words sent to OpenAI, how a cost is stored,
// old release notes, and files that belong to sync and storage.
const other = new Set(['update.mjs', 'vault.mjs', 'sync.mjs', 'cloud.mjs', 'linked-photos.mjs', 'photo-copies.mjs', 'chat-request.mjs'])
const stored = [/model and reasoning/, /^For a (?:baseline use|comparison, compare)/, / input tokens and /, / output tokens/, /^ reasoning · high image detail/]

test('the app uses one everyday word for each idea', () => {
  const found = []
  for (const name of readdirSync('src').filter(name => name.endsWith('.mjs') && !other.has(name) && !name.startsWith('journal-sync'))) {
    for (const [index, line] of readFileSync('src/' + name, 'utf8').split('\n').entries()) {
      if (/^\s*(?:\/\/|\*|import )/.test(line)) continue
      for (const [quoted] of line.matchAll(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g)) {
        const text = quoted.slice(1, -1)
        if (label(text.trim()) && hard.test(text.replace(/\$\{[^}]*\}/g, '')) && !stored.some(rule => rule.test(text))) found.push(name + ':' + (index + 1) + ' ' + text)
      }
    }
  }
  assert.deepEqual(found, [])
})
