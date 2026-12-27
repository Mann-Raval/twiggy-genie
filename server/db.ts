import 'dotenv/config'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as embeddedDrizzle } from 'drizzle-orm/pglite'
import { migrate as embeddedMigrate } from 'drizzle-orm/pglite/migrator'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { mkdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

async function waitForPostgres(pool: Pool) {
  for (let attempt = 1; ; attempt++) {
    try {
      const client = await pool.connect()
      client.release()
      return
    } catch (error) {
      if (attempt === 3) throw error
      console.warn(`PostgreSQL connection failed on startup, retrying (${attempt}/2).`)
      await delay(attempt * 1000)
    }
  }
}

export function openDatabase(url = process.env.DATABASE_URL, location = process.env.DATABASE_LOCATION || '.local/postgres') {
  const migrationsFolder = './drizzle'
  if (url) {
    const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 4000 })
    pool.on('error', (error: Error & { code?: string }) => {
      console.warn('Idle PostgreSQL connection lost', error.code ?? error.name)
    })
    const db = drizzle(pool)
    return { db, waitUntilReady: () => waitForPostgres(pool),
      migrate: () => migrate(db, { migrationsFolder }), close: () => pool.end() }
  }
  if (location !== 'memory://') mkdirSync('.local', { recursive: true })
  const client = new PGlite(location)
  const db = embeddedDrizzle(client)
  return { db, migrate: () => embeddedMigrate(db, { migrationsFolder }), close: () => client.close() }
}

export type Database = ReturnType<typeof openDatabase>['db']
