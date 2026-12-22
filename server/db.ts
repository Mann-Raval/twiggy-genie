import 'dotenv/config'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as embeddedDrizzle } from 'drizzle-orm/pglite'
import { migrate as embeddedMigrate } from 'drizzle-orm/pglite/migrator'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { mkdirSync } from 'node:fs'

export function openDatabase(url = process.env.DATABASE_URL, location = process.env.DATABASE_LOCATION || '.local/postgres') {
  const migrationsFolder = './drizzle'
  if (url) {
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
    return { db, migrate: () => migrate(db, { migrationsFolder }), close: () => pool.end() }
  }
  if (location !== 'memory://') mkdirSync('.local', { recursive: true })
  const client = new PGlite(location)
  const db = embeddedDrizzle(client)
  return { db, migrate: () => embeddedMigrate(db, { migrationsFolder }), close: () => client.close() }
}

export type Database = ReturnType<typeof openDatabase>['db']
