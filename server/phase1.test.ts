import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { count, eq } from 'drizzle-orm'
import { createApp } from './app'
import { ensureCatalogue, seed } from './data'
import { openDatabase } from './db'
import { dishes, restaurants, users } from './schema'

test('Phase 1 catalogue, fresh bearer identities and browser profile isolation', async t => {
  const database = openDatabase('', 'memory://')
  await database.migrate()
  const server = createApp(database.db).listen(0, '127.0.0.1')
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    await database.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const request = (path: string, options?: RequestInit) => fetch('http://127.0.0.1:' + address.port + path, options)
  const mutate = (path: string, data: unknown, options: { method?: string; cookie?: string } = {}) =>
    request(path, {
      method: options.method ?? 'POST',
      headers: { 'Content-Type': 'application/json', ...(options.cookie ? { Cookie: options.cookie } : {}) },
      body: JSON.stringify(data),
    })
  const profile = { city: 'Bengaluru', diet: 'eggetarian', allergens: ['peanut'], budget: 500 }

  await t.test('loads the original dataset twice without duplicates', async () => {
    assert.equal(await ensureCatalogue(database.db), true)
    assert.deepEqual(await seed(database.db), { restaurants: 120, dishes: 3000 })
    assert.equal((await database.db.select({ count: count() }).from(restaurants))[0].count, 120)
    assert.equal((await database.db.select({ count: count() }).from(dishes))[0].count, 3000)
    const [dosa] = await database.db.select().from(dishes).where(eq(dishes.id, 'D2114'))
    assert.equal(dosa.restaurantId, 'R085')
    assert.equal(dosa.pricePaise, 27200)
    await database.db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, 'R085'))
    assert.equal(await ensureCatalogue(database.db), false)
    const [venue] = await database.db.select().from(restaurants).where(eq(restaurants.id, 'R085'))
    assert.equal(venue.isOpen, false)
  })
  await t.test('identical eval requests create distinct users and usable tokens', async () => {
    const before = (await database.db.select({ count: count() }).from(users))[0].count
    const tokens: string[] = []
    for (let i = 0; i < 2; i++) {
      const response = await mutate('/api/eval/token', profile)
      assert.equal(response.status, 200)
      const payload = await response.json()
      assert.deepEqual(Object.keys(payload), ['token'])
      tokens.push(payload.token)
      const authenticated = await request('/api/profile', { headers: { Authorization: 'Bearer ' + payload.token } })
      assert.deepEqual(await authenticated.json(), { address: null, ...profile })
    }
    assert.notEqual(tokens[0], tokens[1])
    assert.equal((await database.db.select({ count: count() }).from(users))[0].count, before + 2)
    assert.equal((await mutate('/api/eval/token', { ...profile, diet: 'unknown' })).status, 400)
    assert.equal((await request('/api/profile')).status, 401)
    assert.equal((await request('/api/profile', { headers: { Authorization: 'Bearer ' + 'A'.repeat(43) } })).status, 401)
  })
  await t.test('signup, session login, owner-only edits and logout', async () => {
    const shortSignup = { ...profile, email: 'minimum@example.test', address: 'Test address' }
    const rejected = await mutate('/api/auth/signup', { ...shortSignup, password: '7short!' })
    assert.equal(rejected.status, 400)
    assert.match((await rejected.json()).error, /at least 8 characters/)
    const minimumPassword = '8digits!'
    assert.equal((await mutate('/api/auth/signup', { ...shortSignup, password: minimumPassword })).status, 201)
    assert.equal((await mutate('/api/auth/login', { email: shortSignup.email, password: minimumPassword })).status, 200)
    const password = 'development test password'
    const signup = async (email: string, address: string) => {
      const res = await mutate('/api/auth/signup', { ...profile, email, address, password })
      assert.equal(res.status, 201)
      assert.match(res.headers.get('set-cookie') ?? '', /HttpOnly.*SameSite=Strict/i)
      return res.headers.get('set-cookie')!.split(';')[0]
    }
    const first = await signup('first@example.test', 'Test address 1')
    const second = await signup('second@example.test', 'Test address 2')
    const mismatch = { ...profile, city: 'Delhi', address: 'Test address, Bangalore 560001, India' }
    const badSignup = await mutate('/api/auth/signup', { ...mismatch, email: 'mismatch@example.test', password })
    assert.equal(badSignup.status, 400)
    assert.match((await badSignup.json()).error, /Bengaluru.*Delhi/)
    const badUpdate = await mutate('/api/profile', mismatch, { method: 'PUT', cookie: first })
    assert.equal(badUpdate.status, 400)
    assert.equal((await (await request('/api/profile', { headers: { Cookie: first } })).json()).city, 'Bengaluru')
    assert.equal((await mutate('/api/auth/login', { email: 'first@example.test', password: 'incorrect password' })).status, 401)
    const login = await mutate('/api/auth/login', { email: 'FIRST@example.test', password })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    assert.equal((await mutate('/api/profile', { ...profile, address: 'Changed', budget: 700 }, { method: 'PUT', cookie })).status, 200)
    assert.equal((await (await request('/api/profile', { headers: { Cookie: first } })).json()).budget, 700)
    assert.equal((await (await request('/api/profile', { headers: { Cookie: second } })).json()).address, 'Test address 2')
    assert.equal((await request('/api/auth/logout', { method: 'POST', headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' } })).status, 403)
    assert.equal((await request('/api/auth/logout', { method: 'POST', headers: { Cookie: cookie } })).status, 204)
    assert.equal((await request('/api/profile', { headers: { Cookie: cookie } })).status, 401)
  })
  await t.test('a browser assistant connection is secret-on-create, scoped to its owner and revocable', async () => {
    const path = '/api/assistant/connection'
    assert.equal((await request(path, { method: 'POST' })).status, 401)
    const signup = async (email: string, city: string) => {
      const response = await mutate('/api/auth/signup', { email, password: 'Workspace test password', ...profile, city, address: 'Test address' })
      assert.equal(response.status, 201)
      return response.headers.get('set-cookie')!.split(';')[0]
    }
    const owner = await signup('assistant-owner@example.test', 'Bengaluru')
    const other = await signup('assistant-other@example.test', 'Delhi')
    const create = async () => {
      const response = await request(path, { method: 'POST', headers: { Cookie: owner } })
      assert.equal(response.status, 201)
      return response.json()
    }
    const profileFor = (token: string) => request('/api/profile', { headers: { Authorization: `Bearer ${token}` } })
    const first = await create()
    const visible = await (await request(path, { headers: { Cookie: owner } })).json()
    assert.deepEqual(visible, { expiresAt: first.expiresAt })
    assert.equal((await (await profileFor(first.token)).json()).city, 'Bengaluru')
    assert.equal((await request(path, { method: 'DELETE', headers: { Cookie: other } })).status, 204)
    assert.equal((await profileFor(first.token)).status, 200)
    const rotated = await create()
    assert.equal((await profileFor(first.token)).status, 401)
    assert.equal((await profileFor(rotated.token)).status, 200)
    assert.equal((await request(path, { method: 'DELETE', headers: { Cookie: owner } })).status, 204)
    assert.equal((await profileFor(rotated.token)).status, 401)
  })
})
