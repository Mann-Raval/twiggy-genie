import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Pool } from 'pg'
import { openDatabase } from './db'

test('PostgreSQL startup retries a failed handshake and handles idle disconnects', async t => {
  let attempts = 0
  let releases = 0
  let pool: Pool | undefined
  t.mock.method(Pool.prototype, 'connect', async function (this: Pool) {
    pool = this
    if (++attempts === 1) throw new Error('database waking up')
    return { release: () => { releases++ } }
  })
  const database = openDatabase('postgresql://localhost/twiggy-test')
  t.after(() => database.close())
  await database.waitUntilReady?.()
  assert.equal(attempts, 2)
  assert.equal(releases, 1)
  assert(pool)
  assert.equal(pool.emit('error', new Error('idle connection closed')), true)
})
