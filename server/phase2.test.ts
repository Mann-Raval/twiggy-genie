import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { and, eq } from 'drizzle-orm'
import { createApp } from './app'
import { seed } from './data'
import { openDatabase } from './db'
import { dishes, orders, restaurants } from './schema'

test('Phase 2 commerce API', async t => {
  const database = openDatabase('', 'memory://')
  await database.migrate()
  await seed(database.db)
  let millis = Date.UTC(2026, 11, 22, 12)
  const clock = () => new Date(millis)
  const server = createApp(database.db, false, false, clock).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    await database.close()
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const request = async (path: string, token?: string, body?: object) => {
    const response = await fetch('http://127.0.0.1:' + address.port + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  const fresh = async (budget = 5000) => {
    const response = await request('/eval/token', undefined, { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget })
    assert.equal(response.status, 200)
    return response.data.token as string
  }
  const add = (token: string, input = {}) => request('/cart/items', token, { dishId: 'D2114', ...input })
  const preview = (token: string) => request('/orders/preview', token, {})
  const place = (token: string, confirmationId: string, extras = {}) => request('/orders', token, { confirmationId, ...extras })

  await t.test('delivery events push the simulator stages only to the order owner', async () => {
    const owner = await fresh()
    const stranger = await fresh()
    await add(owner)
    const { data: quote } = await preview(owner)
    const { data: receipt } = await place(owner, quote.confirmationId)
    const url = 'http://127.0.0.1:' + address.port + '/api/orders/' + receipt.orderId + '/events'
    const unauthorized = await fetch(url, { headers: { Authorization: 'Bearer ' + stranger } })
    assert.equal(unauthorized.status, 404)
    await unauthorized.body?.cancel()
    const response = await fetch(url, { headers: { Authorization: 'Bearer ' + owner }, signal: AbortSignal.timeout(5000) })
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/)
    const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    const nextStatus = async () => {
      while (true) {
        const boundary = buffer.indexOf('\n\n')
        if (boundary >= 0) {
          const event = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          const payload = event.split('\n').find(line => line.startsWith('data: '))
          if (payload) return JSON.parse(payload.slice(6)).status
          continue
        }
        const { value, done } = await stream.read()
        assert(!done, 'Stream ended before the expected status.')
        buffer += value
      }
    }
    try {
      assert.equal(await nextStatus(), 'PLACED')
      millis += 60000
      assert.equal(await nextStatus(), 'PREPARING')
      millis += 28000
      assert.equal(await nextStatus(), 'DELIVERED')
    } finally {
      await stream.cancel()
    }
  })

  await t.test('search returns a matching dish, menu flags safety and closed sites cannot take orders', async () => {
    const token = await fresh()
    assert.equal((await request('/restaurants')).status, 401)
    const result = await request('/restaurants?maxTotal=300&strictBudget=true&maxEta=30&minSpice=4', token)
    assert.equal(result.status, 200)
    const matches = result.data.restaurants.flatMap((venue: { matchingDishes: object[] }) => venue.matchingDishes)
    assert(matches.some((dish: { id: string; etaMinutes: number }) => dish.id === 'D2114' && dish.etaMinutes === 20))
    for (const dish of matches) {
      assert(dish.pricePaise < 30000 && dish.etaMinutes <= 30 && dish.spiceLevel >= 4)
      assert.equal(dish.vegType, 'veg')
      assert(!dish.allergens.includes('peanut'))
    }
    assert.equal((await request('/restaurants/R085/menu', token)).data.dishes.length, 25)
    const [closed] = await database.db.select().from(restaurants)
      .where(and(eq(restaurants.city, 'Bengaluru'), eq(restaurants.isOpen, false)))
    const [dish] = await database.db.select().from(dishes).where(eq(dishes.restaurantId, closed.id))
    assert.equal((await add(token, { dishId: dish.id })).data.code, 'RESTAURANT_CLOSED')
  })

  await t.test('cart edits are isolated and denied edits preserve quantities and restrictions', async () => {
    const first = await fresh(600)
    const other = await fresh()
    const added = await add(first, { constraints: { maxTotal: 300, strictBudget: true, maxEta: 30 } })
    assert.equal(added.data.quote.totalPaise, 27200)
    const denied = await add(first, { operation: 'set', quantity: 2, constraints: { maxTotal: 600 } })
    assert.equal(denied.data.code, 'BUDGET_EXCEEDED')
    assert.equal((await request('/cart', first)).data.lines[0].quantity, 1)
    assert.deepEqual((await request('/cart', other)).data.lines, [])
    const menu = (await request('/restaurants/R085/menu', other)).data
    const unsafe = menu.dishes.find((dish: { eligible: boolean }) => !dish.eligible)
    assert(unsafe)
    await add(other)
    assert.equal((await add(other, { operation: 'swap', replacementDishId: unsafe.id })).data.code, 'UNSAFE_DISH')
    assert.equal((await request('/cart', other)).data.lines[0].dishId, 'D2114')
  })

  await t.test('delivery ETA prefers the saved delivery point', async () => {
    const [venue] = await database.db.select().from(restaurants).where(eq(restaurants.id, 'R085'))
    const signup = await fetch('http://127.0.0.1:' + address.port + '/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'location@example.test', password: 'Location test password', address: 'Near the restaurant',
        city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 500,
        deliveryPoint: { lat: venue.lat, lng: venue.lng },
      }),
    })
    assert.equal(signup.status, 201)
    const cookie = signup.headers.get('Set-Cookie')!.split(';')[0]
    const response = await fetch('http://127.0.0.1:' + address.port + '/api/restaurants/R085/menu', {
      headers: { Cookie: cookie },
    })
    const menu = await response.json()
    const dosa = menu.dishes.find((dish: { id: string }) => dish.id === 'D2114')
    assert.equal(dosa.etaMinutes, 12)
  })

  await t.test('checkout rejects missing, foreign, changed and expired previews and races safely', async () => {
    const owner = await fresh()
    const stranger = await fresh()
    assert.equal((await request('/orders', owner, {})).status, 400)
    await add(owner)
    let confirmation = (await preview(owner)).data.confirmationId
    assert.equal((await place(stranger, confirmation)).data.code, 'INVALID_CONFIRMATION')
    await add(owner, { operation: 'set', quantity: 2 })
    assert.equal((await place(owner, confirmation)).data.code, 'INVALID_CONFIRMATION')
    confirmation = (await preview(owner)).data.confirmationId
    millis += 300001
    assert.equal((await place(owner, confirmation)).data.code, 'INVALID_CONFIRMATION')
    confirmation = (await preview(owner)).data.confirmationId
    const results = await Promise.all([place(owner, confirmation), place(owner, confirmation)])
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409])
    const orderId = results.find(result => result.status === 201)!.data.orderId
    assert.equal((await request('/orders/' + orderId, stranger)).status, 404)
    assert.deepEqual((await request('/cart', owner)).data.lines, [])
    for (const [elapsed, status] of [[0, 'PLACED'], [5000, 'ACCEPTED'], [59999, 'ACCEPTED'], [60000, 'PREPARING'],
      [72000, 'OUT_FOR_DELIVERY'], [88000, 'DELIVERED']] as const) {
      const current = millis
      millis += elapsed
      assert.equal((await request('/orders/' + orderId, owner)).data.status, status)
      millis = current
    }
    const cancelPath = '/orders/' + orderId + '/cancel'
    assert.equal((await request(cancelPath, stranger, {})).status, 404)
    const current = millis
    millis += 60000
    assert.equal((await request(cancelPath, owner, {})).data.code, 'CANCELLATION_CLOSED')
    millis = current + 55000
    assert.equal((await request(cancelPath, owner, {})).data.status, 'CANCELLED')
    millis += 88000
    assert.equal((await request('/orders/' + orderId, owner)).data.status, 'CANCELLED')
  })

  await t.test('orders saved before the cancellation change retain their original timeline', async () => {
    const user = await fresh()
    await add(user)
    const confirmationId = (await preview(user)).data.confirmationId
    const { data: placed } = await place(user, confirmationId)
    const byId = eq(orders.id, placed.orderId)
    const [saved] = await database.db.select().from(orders).where(byId)
    const { schedule: _schedule, ...legacySnapshot } = saved.snapshot
    await database.db.update(orders).set({ snapshot: legacySnapshot }).where(byId)
    millis += 12000
    assert.equal((await request('/orders/' + placed.orderId, user)).data.status, 'PREPARING')
    millis += 28000
    assert.equal((await request('/orders/' + placed.orderId, user)).data.status, 'DELIVERED')
  })

  await t.test('high-value checkout requires a second challenge and rechecks restaurant availability', async () => {
    const owner = await fresh()
    await add(owner, { quantity: 8 })
    const confirmationId = (await preview(owner)).data.confirmationId
    const first = await place(owner, confirmationId)
    assert.equal(first.data.code, 'SECOND_CONFIRMATION_REQUIRED')
    assert.equal(first.data.totalPaise, 217600)
    assert.equal((await request('/cart', owner)).data.lines[0].quantity, 8)
    const challenge = { secondConfirmationChallenge: first.data.secondConfirmationChallenge }
    await database.db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, 'R085'))
    assert.equal((await place(owner, confirmationId, challenge)).data.code, 'RESTAURANT_CLOSED')
    await database.db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, 'R085'))
    assert.equal((await place(owner, confirmationId, challenge)).status, 201)
  })
})
