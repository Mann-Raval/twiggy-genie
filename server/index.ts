import express from 'express'
import { resolve } from 'node:path'
import { createApp } from './app'
import { openDatabase } from './db'
import { ensureCatalogue } from './data'

const production = process.env.NODE_ENV === 'production'
if (production && !process.env.DATABASE_URL) throw new Error('DATABASE_URL is required in production')
const database = openDatabase()
await database.migrate()
if (process.env.SEED_ON_START === '1' && await ensureCatalogue(database.db)) {
  console.log('Official catalogue seeded.')
}
const app = createApp(database.db, production, process.env.TRUST_PROXY === '1')
app.use(express.static(resolve('dist')))
app.get(['/', '/profile', '/orders'], (_req, res) => res.sendFile(resolve('dist/index.html')))
const server = app.listen(Number(process.env.PORT || 3000), () => console.log('Twiggy API ready'))
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => { void database.close() }))
}
