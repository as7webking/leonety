import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { getDisposableProjectId } from '../../scripts/check-local-e2e-db.mjs'

test('preflight requires explicit confirmation and a separate unlinked project', () => {
  const dir = mkdtempSync(join(tmpdir(), 'leonety-e2e-check-'))
  try {
    mkdirSync(join(dir, 'supabase'))
    const config = join(dir, 'supabase/config.toml')
    writeFileSync(config, 'project_id = "monvia"\n[api]\nport = 54321\n')
    assert.throws(() => getDisposableProjectId(dir, 'YES'))
    writeFileSync(config, 'project_id = "leonety-e2e-test"\n[api]\nport = 55321\n[db]\nport = 55322\n')
    assert.throws(() => getDisposableProjectId(dir, 'NO'))
    assert.equal(getDisposableProjectId(dir, 'YES'), 'leonety-e2e-test')
    mkdirSync(join(dir, 'supabase/.temp'))
    writeFileSync(join(dir, 'supabase/.temp/project-ref'), 'linked')
    assert.throws(() => getDisposableProjectId(dir, 'YES'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
