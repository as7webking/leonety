import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = process.cwd()

test('the client translation provider does not import the full locale dictionaries', () => {
  const provider = readFileSync(join(root, 'src/contexts/i18n-context.tsx'), 'utf8')
  const layout = readFileSync(join(root, 'src/app/layout.tsx'), 'utf8')
  const endpoint = readFileSync(join(root, 'src/app/api/i18n/route.ts'), 'utf8')

  assert.doesNotMatch(provider, /from ['"]@\/lib\/i18n['"]|dictionaries\[/)
  assert.match(provider, /initialDictionary/)
  assert.match(provider, /\/api\/i18n\?locale=/)
  assert.match(layout, /initialDictionary=\{dictionaries\[initialLocale\]\}/)
  assert.match(endpoint, /dictionary: dictionaries\[locale\]/)
})
