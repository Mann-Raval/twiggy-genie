import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ChatEvent } from '../shared/chat'

const { values } = parseArgs({ options: {
  url: { type: 'string', default: 'http://127.0.0.1:3000' },
  chat: { type: 'boolean', default: false },
  checkout: { type: 'boolean', default: false },
} })
const base = new URL(values.url!)
const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
if ((!local && base.protocol !== 'https:') || (local && !['http:', 'https:'].includes(base.protocol)) || base.username || base.password) {
  throw new Error('Use an HTTPS deployment URL or a local HTTP URL.')
}
async function request(path: string, options?: RequestInit) {
  const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(85000), ...options })
  assert(response.ok, `${path} returned HTTP ${response.status}`)
  return response
}

const health = await (await request('/api/health')).json()
assert.equal(health.status, 'ok')
const page = await (await request('/')).text()
assert.match(page, /<div id="root"/)
const asset = /<script[^>]+src="(\/assets\/[^"]+)"/.exec(page)?.[1]
assert(asset, 'The built JavaScript asset is missing from the page.')
const script = await request(asset)
assert.match(script.headers.get('Content-Type') ?? '', /javascript/)
console.log('PASS database health, website and built JavaScript')

const mint = await request('/api/eval/token', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 600 }),
})
const { token } = await mint.json()
assert.equal(typeof token, 'string')
const headers = { Authorization: 'Bearer ' + token }
const endpoint = new URL('/mcp', base)
const anonymous = await fetch(endpoint, { method: 'POST', signal: AbortSignal.timeout(10000) })
assert.equal(anonymous.status, 401)
const client = new Client({ name: 'twiggy-release-smoke', version: '1.0.0' })
try {
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers } }))
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(), [
    'add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart',
  ])
  assert(tools.every(tool => tool.inputSchema.type === 'object' && tool.outputSchema?.type === 'object'))
  const search = await client.callTool({ name: 'search_restaurants', arguments: {
    max_total: 300, strict_budget: true, max_eta_minutes: 30, min_spice: 4,
  } })
  assert(!search.isError, 'MCP catalogue search failed.')
  const payload = search.structuredContent as { restaurants?: { id: string }[] } | undefined
  assert(payload?.restaurants?.some(venue => venue.id === 'R085'), 'Expected seeded Bengaluru reference restaurant.')
  console.log('PASS bearer authentication, eight typed MCP tools and seeded catalogue')

  if (values.chat) {
    const snapshot = await (await request('/api/chat', { headers })).json()
    assert(snapshot.configured, 'Live Genie model is not configured.')
    const turn = await request('/api/chat', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'message', text: 'What details should I give you to help choose a meal?' }),
    })
    const events = (await turn.text()).trim().split('\n').map(line => JSON.parse(line) as ChatEvent)
    assert(events.some(event => event.type === 'complete') && events.some(event => event.type === 'usage'))
    assert(!events.some(event => event.type === 'error' || event.type === 'order'))
    console.log('PASS live chat streamed a model response without placing an order')
  }
  if (values.checkout) {
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args })
      assert(!result.isError && result.structuredContent, `${name} failed.`)
      return result.structuredContent as Record<string, unknown>
    }
    const cart = await call('add_to_cart', { dish_id: 'D2114' })
    assert.equal((cart.quote as { totalPaise: number }).totalPaise, 27200)
    const preview = await call('preview_order')
    const confirmation = { confirmation_id: preview.confirmation_id }
    const placed = await call('place_order', confirmation)
    const order = placed.order as { orderId: string; totalPaise: number }
    assert.equal(order.totalPaise, 27200)
    const tracked = await call('track_order', { order_id: order.orderId })
    assert.equal(tracked.totalPaise, 27200)
    assert((await client.callTool({ name: 'place_order', arguments: confirmation })).isError)
    console.log('PASS simulated checkout, tracking and rejection of preview reuse')
  }
} finally {
  await client.close()
}
