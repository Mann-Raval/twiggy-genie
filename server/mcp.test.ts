import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createApp } from './app'
import { seed } from './data'
import { openDatabase } from './db'

test('authenticated MCP clients can order using the published tool contract', async t => {
  const database = openDatabase('', 'memory://')
  await database.migrate()
  await seed(database.db)
  let now = Date.UTC(2026, 11, 22, 12)
  const server = createApp(database.db, false, false, () => new Date(now)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  const endpoint = new URL('/mcp', origin)
  const clients: Client[] = []
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()))
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    await database.close()
  })

  async function connect(budget: number) {
    const response = await fetch(origin + '/api/eval/token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ city: 'Bengaluru', diet: 'veg', allergens: ['Peanuts'], budget }),
    })
    assert.equal(response.status, 200)
    const { token } = await response.json()
    const client = new Client({ name: 'twiggy-integration-client', version: '1.0.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }))
    return client
  }
  const raw = (client: Client, name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args })
  const success = async (client: Client, name: string, args?: Record<string, unknown>) => {
    const response = await raw(client, name, args)
    assert(!response.isError, JSON.stringify(response.content))
    return response.structuredContent as Record<string, any>
  }
  const failure = async (client: Client, name: string, args?: Record<string, unknown>) => {
    const response = await raw(client, name, args)
    assert.equal(response.isError, true)
    const [entry] = response.content as { text: string }[]
    return JSON.parse(entry.text)
  }

  const unauthenticated = await fetch(endpoint, { method: 'POST' })
  assert.equal(unauthenticated.status, 401)
  const client = await connect(600)
  const other = await connect(5000)
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(), [
    'add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order',
    'search_restaurants', 'track_order', 'view_cart',
  ])
  assert(tools.every(tool => tool.inputSchema.type === 'object' && tool.outputSchema?.type === 'object'))
  const search = await success(client, 'search_restaurants', {
    max_total: 300, strict_budget: true, max_eta_minutes: 30, min_spice: 4, exclude_allergens: ['peanuts'],
  })
  assert(search.restaurants.some((item: { id: string }) => item.id === 'R085'))
  const potentiallyInjected = await success(client, 'get_menu', { restaurant_id: 'R007' })
  assert(!('description' in potentiallyInjected.restaurant))
  const filtered = await success(client, 'get_menu', { restaurant_id: 'R085', max_total: 300, max_eta_minutes: 30 })
  assert(filtered.dishes.some((item: { id: string }) => item.id === 'D2114'))
  assert(filtered.dishes.every((item: { pricePaise: number; eligible: boolean }) => item.pricePaise <= 30000 && item.eligible))

  const firstEdit = { dish_id: 'D2114', request_id: 'first-add', constraints: { max_total: 300, strict_budget: true } }
  const added = await success(client, 'add_to_cart', firstEdit)
  assert.equal(added.quote.totalPaise, 27200)
  assert.deepEqual(await success(client, 'add_to_cart', firstEdit), added)
  assert.equal((await failure(client, 'add_to_cart', { ...firstEdit, quantity: 2 })).code, 'REQUEST_ID_REUSED')
  const edit = { dish_id: 'D2114', operation: 'set', quantity: 2, expected_version: added.version, request_id: 'double' }
  const budget = await failure(client, 'add_to_cart', edit)
  assert.equal(budget.code, 'BUDGET_EXCEEDED')
  assert.equal(budget.proposedTotalPaise, 54400)
  assert.equal((await success(client, 'view_cart')).quote.totalPaise, 27200)
  const approved = { ...edit, budget_challenge: budget.budgetChallenge }
  assert.equal((await failure(client, 'add_to_cart', { ...approved, quantity: 1 })).code, 'INVALID_BUDGET_CHALLENGE')
  assert.equal((await failure(other, 'add_to_cart', { ...approved, expected_version: 0 })).code, 'INVALID_BUDGET_CHALLENGE')
  const doubled = await success(client, 'add_to_cart', approved)
  assert.equal(doubled.quote.totalPaise, 54400)
  assert.deepEqual(await success(client, 'add_to_cart', approved), doubled)
  assert.deepEqual((await success(other, 'view_cart')).lines, [])

  const stale = await success(client, 'preview_order')
  assert.equal((await failure(other, 'place_order', { confirmation_id: stale.confirmation_id })).code, 'INVALID_CONFIRMATION')
  now += 300001
  assert.equal((await failure(client, 'place_order', { confirmation_id: stale.confirmation_id })).code, 'INVALID_CONFIRMATION')
  const preview = await success(client, 'preview_order')
  const placed = await success(client, 'place_order', { confirmation_id: preview.confirmation_id })
  const order_id = placed.order.orderId
  assert.equal((await success(client, 'track_order', { order_id })).status, 'PLACED')
  assert.equal((await failure(other, 'track_order', { order_id })).code, 'ORDER_NOT_FOUND')
  now += 55000
  assert.equal((await success(client, 'cancel_order', { order_id })).status, 'CANCELLED')
  assert.equal((await failure(client, 'place_order', { confirmation_id: preview.confirmation_id })).code, 'INVALID_CONFIRMATION')

  await success(other, 'add_to_cart', { dish_id: 'D2114', quantity: 8 })
  const expensive = await success(other, 'preview_order')
  assert.equal(expensive.requires_second_approval, true)
  const second = await success(other, 'place_order', { confirmation_id: expensive.confirmation_id })
  assert.equal(second.second_confirmation.code, 'SECOND_CONFIRMATION_REQUIRED')
  assert.equal(second.order, undefined)
  const receipt = await success(other, 'place_order', {
    confirmation_id: expensive.confirmation_id, second_confirmation_challenge: second.second_confirmation.challenge,
  })
  assert.equal(receipt.order.totalPaise, 217600)
  now += 60000
  assert.equal((await failure(other, 'cancel_order', { order_id: receipt.order.orderId })).code, 'CANCELLATION_CLOSED')
})
