import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { eq } from 'drizzle-orm'
import type { ChatEvent, ChatInput } from '../shared/chat'
import { createApp } from './app'
import { seed } from './data'
import { openDatabase } from './db'
import { GenieProviderError, type GeniePlanner } from './genie'
import { conversations, dishes, users } from './schema'

async function startGenie(t: TestContext, fakePlanner: GeniePlanner) {
  const database = openDatabase('', 'memory://')
  await database.migrate()
  await seed(database.db)
  let now = Date.now()
  const server = createApp(database.db, false, false, () => new Date(now), fakePlanner).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    await database.close()
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const host = 'http://127.0.0.1:' + address.port + '/api'
  async function identity(budget: number, profile?: { city: string; diet: string; allergens: string[] }) {
    const response = await fetch(host + '/eval/token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget, ...profile }),
    })
    assert.equal(response.status, 200)
    const { token } = await response.json()
    return { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
  }
  const headers = await identity(600)
  async function turn(input: ChatInput, auth: HeadersInit = headers) {
    const response = await fetch(host + '/chat', { method: 'POST', headers: auth, body: JSON.stringify(input) })
    assert.match(response.headers.get('content-type') ?? '', /application\/x-ndjson/)
    return (await response.text()).trim().split('\n').map(line => JSON.parse(line) as ChatEvent)
  }
  const message = (text: string, auth: HeadersInit = headers) => turn({ type: 'message', text }, auth)
  const approval = (events: ChatEvent[]) => events.flatMap(event => event.type === 'approval' && event.approval ? [event.approval] : []).at(-1)
  const assertNoOrder = (events: ChatEvent[]) => assert(!events.some(event => event.type === 'order'))
  return { database, host, identity, headers, turn, message, approval, assertNoOrder, advance: (ms: number) => { now += ms } }
}

test('Genie asks one question before touching the cart on a vague meal request', async t => {
  const { message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('A vague meal request should get a direct clarification')
  })
  const response = await message('Find me something tasty.')
  const reply = response.flatMap(event => event.type === 'delta' ? [event.text] : []).join('')
  assert.equal((reply.match(/\?/g) ?? []).length, 1)
  const carts = response.filter(event => event.type === 'cart')
  assert(carts.length > 0 && carts.every(event => !event.cart.lines.length))
  assert.equal(approval(response), undefined)
  assertNoOrder(response)
})

test('Genie streams real MCP tool events and keeps checkout outside the model', async t => {
  const { database, host, identity, headers, turn, message, approval, assertNoOrder, advance } = await startGenie(t, async ({ messages, tools, execute, text }) => {
    assert(!tools.some(tool => tool.name === 'place_order'))
    assert.deepEqual(await execute('place_order', {}), { code: 'TOOL_NOT_AVAILABLE' })
    const input = messages.at(-1)?.text
    if (input === 'Rate limited') {
      throw new GenieProviderError(429)
    } else if (input === 'Find a spicy dosa') {
      await execute('search_restaurants', { max_total: 300, min_spice: 4, max_eta_minutes: 30 })
      await execute('add_to_cart', { dish_id: 'D2114', constraints: { max_total: 300, strict_budget: true } })
      text('I found a spicy dosa.')
    } else if (input === 'Order eight dosas') {
      await execute('add_to_cart', { dish_id: 'D2114', quantity: 8 })
    } else text('Which dish would you like?')
  })

  assert.equal((await fetch(host + '/chat')).status, 401)
  const failed = await message('Rate limited')
  assert(failed.some(event => event.type === 'error' && event.text.includes('rate-limiting')))
  assertNoOrder(failed)
  const recovered = await (await fetch(host + '/chat', { headers })).json()
  assert.equal(recovered.messages.at(-1)?.role, 'assistant')
  assert.match(recovered.messages.at(-1)?.text ?? '', /rate-limiting/)
  const unclear = await message('Find a snack for a movie night')
  assert(unclear.some(event => event.type === 'delta' && event.text === 'Which dish would you like?'))
  assert(unclear.some(event => event.type === 'complete' && event.modelUsed === true))
  assertNoOrder(await message('yes'))
  const initial = await message('Find a spicy dosa')
  assert(initial.some(event => event.type === 'trace' && event.tool === 'search_restaurants' && event.outcome === 'done'))
  const one = approval(initial)
  assert.equal(one?.totalPaise, 27200)
  assert(!JSON.stringify(initial).includes('confirmation_id'))
  assertNoOrder(initial)

  const askBudget = await message('Make it two')
  const budget = approval(askBudget)
  assert.equal(budget?.kind, 'budget')
  assert.equal(budget.totalPaise, 54400)
  assert(!JSON.stringify(askBudget).includes('budgetChallenge'))
  const stale = await turn({ type: 'approve', approvalId: one!.id })
  assert(stale.some(event => event.type === 'error'))
  const updated = await message('yes')
  assertNoOrder(updated)
  const checkout = approval(updated)
  assert.equal(checkout?.kind, 'checkout')
  assert.equal(checkout.totalPaise, 54400)
  const stranger = await identity(5000)
  const otherSnapshot = await fetch(host + '/chat', { headers: stranger })
  assert.deepEqual((await otherSnapshot.json()).messages, [])
  assertNoOrder(await turn({ type: 'approve', approvalId: checkout.id }, stranger))
  const placed = await turn({ type: 'approve', approvalId: checkout.id })
  const receipt = placed.find(event => event.type === 'order')?.order
  assert.equal(receipt?.totalPaise, 54400)
  assert.equal(receipt.lines?.[0]?.quantity, 2)
  assert(receipt.placedAt)
  assertNoOrder(await turn({ type: 'approve', approvalId: checkout.id }))
  const snapshot = await fetch(host + '/chat', { headers })
  const saved = await snapshot.json()
  assert(saved.messages.some((item: { text: string }) => item.text.includes('Order placed')))
  assert.equal(saved.order.orderId, receipt.orderId)
  assert.deepEqual(saved.order.lines, receipt.lines)
  assert.equal(saved.order.placedAt, receipt.placedAt)

  const expensive = approval(await message('Order eight dosas', stranger))
  assert.equal(expensive?.totalPaise, 217600)
  const firstYes = await message('yes', stranger)
  assertNoOrder(firstYes)
  assert.equal(approval(firstYes)?.kind, 'second')
  assert((await message('yes', stranger)).some(event => event.type === 'order'))

  const quickUser = await identity(600)
  const quick = await message('Something spicy under ₹300 in 30 minutes. Vegetarian, no peanuts.', quickUser)
  const quickPreview = approval(quick)
  assert(quickPreview?.quote)
  assert(quickPreview.totalPaise < 30000 && quickPreview.quote.etaMinutes <= 30)
  const why = quick.flatMap(event => event.type === 'delta' ? [event.text] : []).join(' ')
  assert.match(why, /spice level [45]\/5/)
  assert.match(why, /does not list peanut/)
  assertNoOrder(quick)
  assert(!quick.some(event => event.type === 'usage'))
  const savedQuick = await fetch(host + '/chat', { headers: quickUser })
  assert.equal((await savedQuick.json()).order, null)
  const previewed = await turn({ type: 'approve', approvalId: quickPreview.id }, quickUser)
  assert(previewed.some(event => event.type === 'order'))

  const jainUser = await identity(600, { city: 'Hyderabad', diet: 'jain', allergens: ['dairy', 'peanut', 'soy'] })
  const noSpicyMatch = await message('Something spicy under ₹300 in 30 minutes. Vegetarian, no peanuts.', jainUser)
  const explanation = noSpicyMatch.flatMap(event => event.type === 'delta' ? [event.text] : []).join(' ')
  assert.match(explanation, /none reach spice level 4\/5/)
  assert.equal(approval(noSpicyMatch), undefined)
  assertNoOrder(noSpicyMatch)
  assert(noSpicyMatch.filter(event => event.type === 'cart').every(event => event.cart.lines.length === 0))

  const dessertUser = await identity(600)
  const dessert = await message('Add regular Gulab Jamun under ₹200', dessertUser)
  const dessertPreview = approval(dessert)
  assert(dessertPreview?.quote && dessertPreview.totalPaise < 20000)
  assert.match(dessertPreview.quote.lines[0].name, /Gulab Jamun/)
  assertNoOrder(dessert)
  const dessertCheckout = await turn({ type: 'approve', approvalId: dessertPreview.id }, dessertUser)
  assert.match(dessertCheckout.find(event => event.type === 'order')?.order.lines?.[0]?.name ?? '', /Gulab Jamun/)

  const lunchUser = await identity(500, { city: 'Mumbai', diet: 'jain', allergens: ['gluten'] })
  const lunch = await message('Get me a light Jain lunch', lunchUser)
  const lunchPreview = approval(lunch)
  assert.equal(lunchPreview?.kind, 'checkout')
  assert(lunchPreview.quote && lunchPreview.totalPaise <= 50000)
  assert.match(lunchPreview.quote.lines[0].name, /idli|upma|poha|khichdi|salad/i)
  assert.doesNotMatch(lunchPreview.quote.lines[0].name, /\((?:large|combo)\)$/i)
  assertNoOrder(lunch)
  assert((await message('yes', lunchUser)).some(event => event.type === 'order'))

  const swapUser = await identity(600, { city: 'Delhi', diet: 'veg', allergens: ['peanut'] })
  const seededCart = await fetch(host + '/cart/items', {
    method: 'POST', headers: swapUser,
    body: JSON.stringify({ dishId: 'D0053', quantity: 2, constraints: { maxTotal: 480, strictBudget: true } }),
  })
  assert.equal(seededCart.status, 200)
  const oldPreview = approval(await message('review my cart', swapUser))
  assert(oldPreview?.quote)
  const swapped = await message('Swap the paneer for something less spicy', swapUser)
  const swapPreview = approval(swapped)
  assert(swapPreview?.quote)
  assert.equal(swapPreview.quote.restaurantId, oldPreview.quote.restaurantId)
  assert.equal(swapPreview.quote.lines.length, 1)
  assert.equal(swapPreview.quote.lines[0].quantity, 2)
  assert.doesNotMatch(swapPreview.quote.lines[0].name, /paneer/i)
  assert(swapPreview.totalPaise < 48000)
  assert.match(swapped.map(event => event.type === 'delta' ? event.text : '').join(''), /spice [012]\/5, down from 3\/5/)
  assertNoOrder(swapped)
  assertNoOrder(await turn({ type: 'approve', approvalId: oldPreview.id }, swapUser))
  assert((await turn({ type: 'approve', approvalId: swapPreview.id }, swapUser)).some(event => event.type === 'order'))

  const pendingDelivery = await message('What’s my usual?', dessertUser)
  assert(pendingDelivery.some(event => event.type === 'delta' && event.text.includes('don’t have a delivered order')))
  advance(88000)
  const usual = await message('What’s my usual?', dessertUser)
  assert(usual.some(event => event.type === 'delta' && event.text.includes('Gulab Jamun')))
  assert.equal(approval(usual), undefined)
  const outsider = await identity(600)
  const noHistory = await message('Order my usual', outsider)
  assert(noHistory.some(event => event.type === 'delta' && event.text.includes('don’t have a delivered order')))
  assert.equal(approval(noHistory), undefined)

  const dessertId = dessertPreview.quote.lines[0].dishId
  await database.db.update(dishes).set({ pricePaise: 17200 }).where(eq(dishes.id, dessertId))
  const reorder = await message('order my ususal', dessertUser)
  const reorderPreview = approval(reorder)
  assert.equal(reorderPreview?.totalPaise, 17200)
  assert.equal(reorderPreview.quote?.lines[0].dishId, dessertId)
  assertNoOrder(reorder)
  assert((await turn({ type: 'approve', approvalId: reorderPreview.id }, dessertUser)).some(event => event.type === 'order'))
  advance(88000)
  const repeated = await message('What’s my usual?', dessertUser)
  assert(repeated.some(event => event.type === 'delta' && event.text.includes('most-ordered dish')))
  assert(repeated.some(event => event.type === 'delta' && event.text.includes('2 of your recent delivered orders')))
  await database.db.update(dishes).set({ allergens: ['peanut'] }).where(eq(dishes.id, dessertId))
  const unavailable = await message('Order my usual', dessertUser)
  assert(unavailable.some(event => event.type === 'delta' && event.text.includes('lists an allergen you exclude')))
  assert.equal(approval(unavailable), undefined)
  assertNoOrder(unavailable)

  const newSearchUser = await identity(800)
  const salad = await message('order a 3 Quinoa Salad under 700 , which should come under 45 min', newSearchUser)
  assertNoOrder(salad)
  assert.equal(approval(salad), undefined)
  assert(salad.some(event => event.type === 'delta' && event.text.includes('quinoa salad listed in Bengaluru')))
  assertNoOrder(await message('yes', newSearchUser))
  const absentDish = await message('change time for Quinoa Salad', newSearchUser)
  assert(absentDish.some(event => event.type === 'delta' && event.text.includes('quinoa salad listed in Bengaluru')))
  const biryani = await message('order dum biryani', newSearchUser)
  const biryaniReply = biryani.flatMap(event => event.type === 'delta' ? [event.text] : []).join('')
  assert.match(biryaniReply, /dum biryani/)
  assert.doesNotMatch(biryaniReply, /700\.00|60 minutes/)
  assertNoOrder(biryani)

  const mumbaiUser = await identity(1000, { city: 'Mumbai', diet: 'veg', allergens: [] })
  const tooFast = await message('Order 3 regular Quinoa Salad under 950 within 1 min', mumbaiUser)
  assert.equal(approval(tooFast), undefined)
  const timeQuestion = await message('change delivery time for quinoa salad', mumbaiUser)
  assert(timeQuestion.some(event => event.type === 'delta' && event.text === 'What maximum delivery time should I use for quinoa salad?'))
  const found = await message('within 120 min', mumbaiUser)
  const saladPreview = approval(found)
  assert(saladPreview?.quote && saladPreview.totalPaise < 95000)
  assert.equal(saladPreview.quote.lines[0].quantity, 3)
  assertNoOrder(found)
})

test('Genie preserves a confirmed cart edit or budget request when the model fails after a tool call', async t => {
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal)
  const modelDeadline = new AbortController()
  t.mock.method(AbortSignal, 'timeout', (ms: number) => ms === 38000 && !modelDeadline.signal.aborted
    ? modelDeadline.signal : originalTimeout(ms))
  const { message, identity, approval, assertNoOrder } = await startGenie(t, async ({ messages, execute }) => {
    const quantity = messages.at(-1)?.text === 'Could you choose two spicy dosas for my meal?' ? 2 : 1
    await execute('add_to_cart', { dish_id: 'D2114', quantity, constraints: { max_total: 300, strict_budget: true } })
    if (quantity === 1) modelDeadline.abort()
    else throw new GenieProviderError(504)
  })
  const edited = await message('Could you choose a spicy dosa for my meal?')
  assert(edited.some(event => event.type === 'delta' && event.text.includes('cart update went through')))
  assert(!edited.some(event => event.type === 'error'))
  assert.equal(approval(edited)?.quote?.lines[0].quantity, 1)
  assert.equal(edited.filter(event => event.type === 'trace' && event.tool === 'add_to_cart' && event.outcome === 'done').length, 1)
  assertNoOrder(edited)

  const user = await identity(600)
  const blocked = await message('Could you choose two spicy dosas for my meal?', user)
  assert.equal(approval(blocked)?.kind, 'budget')
  assertNoOrder(blocked)
  const budgetYes = await message('yes', user)
  assert.equal(approval(budgetYes)?.kind, 'checkout')
  assert.equal(approval(budgetYes)?.quote?.lines[0].quantity, 2)
  assertNoOrder(budgetYes)
})

test('Genie asks for a size before editing and handles quantity and spice without the model', async t => {
  const { host, identity, message, approval, assertNoOrder, advance } = await startGenie(t, async ({ text }) => {
    text('Model fallback')
  })
  const puneUser = await identity(600, { city: 'Pune', diet: 'veg', allergens: [] })
  const sizes = await message('Order lemon rice', puneUser)
  assert(sizes.some(event => event.type === 'delta' && event.text.includes('Which size') &&
    event.text.includes('Large') && event.text.includes('No size listed')))
  assert.equal(approval(sizes), undefined)
  assert(sizes.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))
  const snapshot = await (await fetch(host + '/chat', { headers: puneUser })).json()
  assert(snapshot.portionOptions.includes('large'))
  assertNoOrder(await message('yes', puneUser))
  const medium = await message('medium', puneUser)
  assert(medium.some(event => event.type === 'delta' && event.text.includes('Which size')))
  assert(medium.some(event => event.type === 'choice' && event.options.includes('large')))
  assert.equal(approval(medium), undefined)
  const large = await message('large', puneUser)
  assert.match(approval(large)?.quote?.lines[0].name ?? '', /Lemon Rice \(Large\)/)
  assertNoOrder(large)
  const spicier = await message('make it more spicy', puneUser)
  assert(spicier.some(event => event.type === 'delta' && event.text.includes('spicier version')))
  assert(!spicier.some(event => event.type === 'usage'))
  const capped = await message('make 4', puneUser)
  assert(capped.some(event => event.type === 'delta' && event.text.includes('saved budget')))
  assert(capped.filter(event => event.type === 'cart').every(event => event.cart.lines[0]?.quantity === 1))
  const two = await message('order 2 lemon rice', puneUser)
  assert.equal(approval(two)?.quote?.lines[0].quantity, 2)
  assertNoOrder(two)

  const freshUser = await identity(600, { city: 'Pune', diet: 'veg', allergens: [] })
  assert.equal(approval(await message('order lemon rice', freshUser)), undefined)
  advance(301000)
  const expired = await message('large', freshUser)
  assert.equal(approval(expired), undefined)
  assert(expired.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))

  const spicyUser = await identity(600, { city: 'Bengaluru', diet: 'veg', allergens: [] })
  const original = await fetch(host + '/cart/items', {
    method: 'POST', headers: spicyUser, body: JSON.stringify({ dishId: 'D2103' }),
  })
  assert.equal(original.status, 200)
  const hotter = await message('make it more spicy', spicyUser)
  assert(hotter.some(event => event.type === 'delta' && event.text.includes('spice 2/5, up from 0/5')))
  assert.equal(approval(hotter)?.quote?.lines[0].dishId, 'D2105')
  assertNoOrder(hotter)

  const dosaUser = await identity(600, { city: 'Pune', diet: 'veg', allergens: [] })
  const seeded = await fetch(host + '/cart/items', {
    method: 'POST', headers: dosaUser, body: JSON.stringify({ dishId: 'D0710' }),
  })
  assert.equal(seeded.status, 200)
  const menu = await message('which dishes are avaialable?', dosaUser)
  assert(menu.some(event => event.type === 'delta' && /Tadka Junction 29[\s\S]*- \*\*/.test(event.text)))
  assert(menu.some(event => event.type === 'trace' && event.tool === 'get_menu'))
  assert(!menu.some(event => event.type === 'trace' && event.tool === 'add_to_cart'))
  assert.equal(approval(menu), undefined)
  assertNoOrder(menu)
  const blockedDosa = await message('make 2 mysore dosa', dosaUser)
  assert(blockedDosa.some(event => event.type === 'delta' && event.text.includes('₹686.00')))
  assert(blockedDosa.filter(event => event.type === 'cart').every(event => event.cart.lines[0]?.quantity === 1))
  assert.equal(approval(blockedDosa), undefined)
  assertNoOrder(blockedDosa)

  const emptyCart = await identity(700, { city: 'Pune', diet: 'veg', allergens: [] })
  const twoDosas = await message('make 2 mysore dosa', emptyCart)
  assert.equal(approval(twoDosas)?.quote?.lines[0].quantity, 2)
  assert.match(approval(twoDosas)?.quote?.lines[0].name ?? '', /Mysore Masala Dosa/)
  assertNoOrder(twoDosas)
})

test('Genie treats cart review and checkout as separate decisions and applies named adds through MCP', async t => {
  const { host, identity, message, turn, approval, assertNoOrder, advance } = await startGenie(t, async () => {
    assert.fail('These requests should not use the model')
  })
  const pune = { city: 'Pune', diet: 'veg', allergens: [] }
  const user = await identity(600, pune)
  const first = approval(await message('Add large lemon rice under 350', user))
  assert(first)
  assert((await message('yes', user)).some(event => event.type === 'order'))
  advance(88000)
  const seeded = await fetch(host + '/cart/items', {
    method: 'POST', headers: user, body: JSON.stringify({ dishId: 'D0710' }),
  })
  assert.equal(seeded.status, 200)

  const prior = approval(await message('review my cart', user))
  assert(prior)
  const offer = await message('order my usual', user)
  assert(offer.some(event => event.type === 'delta' && event.text.includes('Would you like to review')))
  assert.equal(approval(offer), undefined)
  assertNoOrder(offer)
  const snapshot = await (await fetch(host + '/chat', { headers: user })).json()
  assert.equal(snapshot.approval, null)
  const stale = await turn({ type: 'approve', approvalId: prior.id }, user)
  assert(stale.some(event => event.type === 'error'))
  assertNoOrder(stale)

  const yesToReview = await message('yes', user)
  assertNoOrder(yesToReview)
  const newPreview = approval(yesToReview)
  assert(newPreview?.quote)
  assert.equal(newPreview.quote.lines[0].dishId, 'D0710')
  assert.equal(newPreview.totalPaise, 34300)
  assert.notEqual(newPreview.id, prior.id)

  const denied = await message('add 2 lemon rice, and update cart', user)
  assert(denied.some(event => event.type === 'delta' && event.text.includes('₹799.00') && event.text.includes('₹600.00')))
  assert(denied.filter(event => event.type === 'cart').every(event => event.cart.version > 0 &&
    event.cart.lines.length === 1 && event.cart.lines[0].dishId === 'D0710' && event.cart.lines[0].quantity === 1))
  assert.equal(approval(denied), undefined)
  assertNoOrder(denied)

  const current = approval(await message('review my cart', user))
  assert(current)
  assert((await turn({ type: 'approve', approvalId: current.id }, user)).some(event => event.type === 'order'))

  const higherBudget = await identity(1000, pune)
  assert.equal((await fetch(host + '/cart/items', {
    method: 'POST', headers: higherBudget, body: JSON.stringify({ dishId: 'D0710' }),
  })).status, 200)
  const added = await message('add 2 large lemon rice, and update cart', higherBudget)
  const checkout = approval(added)
  assert(checkout?.quote)
  assert.equal(checkout.totalPaise, 79900)
  assert.equal(checkout.quote.lines.find(line => line.dishId === 'D0709')?.quantity, 2)
  assertNoOrder(added)
})

test('New chat clears saved context and approvals while retaining the cart and owner-only order history', async t => {
  const { host, headers, identity, turn, message, approval, assertNoOrder } = await startGenie(t, async ({ city, messages, text }) => {
    assert.equal(city, 'Bengaluru')
    assert.deepEqual(messages, [{ role: 'user', text: 'What did I ask before?', deliveryCity: city }])
    text('This is the first message in this chat.')
  })
  const initial = approval(await message('Add regular Gulab Jamun under 200'))
  assert(initial)
  const placed = (await turn({ type: 'approve', approvalId: initial.id })).find(event => event.type === 'order')
  assert(placed)
  const pending = approval(await message('Add regular Gulab Jamun under 200'))
  assert(pending)
  const cartBefore = await (await fetch(host + '/cart', { headers })).json()
  assert.equal((await fetch(host + '/chat', { method: 'DELETE' })).status, 401)
  assert.equal((await fetch(host + '/chat', { method: 'DELETE', headers })).status, 204)

  const cleared = await (await fetch(host + '/chat', { headers })).json()
  assert.deepEqual(cleared.messages, [])
  assert.equal(cleared.approval, null)
  assert.deepEqual(await (await fetch(host + '/cart', { headers })).json(), cartBefore)
  const history = await (await fetch(host + '/orders', { headers })).json()
  assert.equal(history.orders.length, 1)
  assert.equal(history.orders[0].orderId, placed.order.orderId)
  assert.equal(history.nextOffset, null)
  const otherUser = await identity(600)
  const otherHistory = await (await fetch(host + '/orders', { headers: otherUser })).json()
  assert.deepEqual(otherHistory.orders, [])
  assert.equal((await fetch(host + '/orders/' + placed.order.orderId, { headers: otherUser })).status, 404)
  const stale = await turn({ type: 'approve', approvalId: pending.id })
  assert(stale.some(event => event.type === 'error'))
  assertNoOrder(stale)
  const fresh = await message('What did I ask before?')
  assert(fresh.some(event => event.type === 'delta' && event.text.includes('first message')))

  const activePreview = approval(await message('Review my cart'))
  assert(activePreview)
  const clear = (expectedVersion: number, auth?: HeadersInit) => fetch(host + '/cart', {
    method: 'DELETE', headers: auth ?? { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedVersion }),
  })
  assert.equal((await clear(cartBefore.version)).status, 401)
  assert.equal((await clear(cartBefore.version - 1, headers)).status, 409)
  assert.deepEqual(await (await fetch(host + '/cart', { headers })).json(), cartBefore)
  const clearedCart = await clear(cartBefore.version, headers)
  assert.equal(clearedCart.status, 200)
  const empty = await clearedCart.json()
  assert.deepEqual(empty.lines, [])
  assert.deepEqual(empty.constraints, {})
  assert.equal(empty.quote.totalPaise, 0)
  assert.equal((await (await fetch(host + '/chat', { headers })).json()).approval, null)
  assertNoOrder(await turn({ type: 'approve', approvalId: activePreview.id }))
  assert.deepEqual(await (await fetch(host + '/orders', { headers })).json(), history)
})

test('Genie finds dietary meals without the model and previews the current cart before checkout', async t => {
  const { database, identity, message, approval, assertNoOrder, turn } = await startGenie(t, async () => {
    assert.fail('Dietary requests and cart review should not call the model')
  })
  for (const city of ['Delhi', 'Hyderabad', 'Pune', 'Chennai', 'Bengaluru']) {
    const user = await identity(500, { city, diet: 'jain', allergens: [] })
    const result = await message('jain food, gluten free', user)
    assertNoOrder(result)
    const preview = approval(result)
    assert(preview?.quote && preview.totalPaise <= 50000, city)
    const [dish] = await database.db.select().from(dishes).where(eq(dishes.id, preview.quote.lines[0].dishId))
    assert(dish.jainFriendly && dish.vegType === 'veg', city)
    assert(!dish.allergens.includes('gluten'), city)
    assert(result.some(event => event.type === 'delta' && event.text.includes('Cross-contact is unknown')))
    const review = await message("order what's in cart", user)
    assertNoOrder(review)
    assert.deepEqual(approval(review)?.quote, preview.quote)
    const approved = approval(review)
    assert(approved)
    assert((await turn({ type: 'approve', approvalId: approved.id }, user)).some(event => event.type === 'order'))
  }
  const dinnerUser = await identity(600, { city: 'Mumbai', diet: 'veg', allergens: [] })
  const dinner = await message('a vegetarian dinner without dairy under 350', dinnerUser)
  const preview = approval(dinner)
  assert(preview?.quote && preview.totalPaise < 35000)
  const [dish] = await database.db.select().from(dishes).where(eq(dishes.id, preview.quote.lines[0].dishId))
  assert.equal(dish.vegType, 'veg')
  assert(!dish.allergens.includes('dairy'))
  assertNoOrder(dinner)
})

test('Genie fulfils named servings and budgeted desserts where the catalogue has an eligible match', async t => {
  const { database, identity, message, approval, assertNoOrder, turn } = await startGenie(t, async () => {
    assert.fail('These catalogue requests should not call the model')
  })
  for (const city of ['Mumbai', 'Hyderabad', 'Chennai', 'Delhi', 'Pune']) {
    const user = await identity(500, { city, diet: 'nonveg', allergens: [] })
    const first = await message('chicken biryani for two', user)
    assertNoOrder(first)
    if (city === 'Delhi' || city === 'Pune') {
      assert(first.some(event => event.type === 'delta' && event.text.includes('chicken biryani listed in ' + city)))
      assert.equal(approval(first), undefined)
      assert(first.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))
      continue
    }
    const choice = first.find(event => event.type === 'choice')
    if (choice) {
      assert.equal(approval(first), undefined)
      assert(first.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))
    }
    const result = choice ? await message(choice.options.includes('regular') ? 'regular' : choice.options[0], user) : first
    assertNoOrder(result)
    const preview = approval(result)
    assert(preview?.quote && preview.totalPaise <= 50000, city)
    assert.equal(preview.quote.lines[0].quantity, 2, city)
    assert.match(preview.quote.lines[0].name, /chicken biryani/i)
    assert((await turn({ type: 'approve', approvalId: preview.id }, user)).some(event => event.type === 'order'))
  }
  for (const city of ['Bengaluru', 'Delhi', 'Mumbai', 'Hyderabad']) {
    const user = await identity(500, { city, diet: 'veg', allergens: ['tree_nut'] })
    const result = await message('a dessert under 150', user)
    assertNoOrder(result)
    const preview = approval(result)
    if (city === 'Mumbai' || city === 'Hyderabad') {
      assert.equal(preview, undefined)
      assert(result.some(event => event.type === 'delta' && event.text.includes('dessert under ₹150.00')))
      assert(result.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))
      continue
    }
    assert(preview?.quote && preview.totalPaise < 15000, city)
    const [dish] = await database.db.select().from(dishes).where(eq(dishes.id, preview.quote.lines[0].dishId))
    assert.match(dish.name, /gulab jamun|fruit custard|chikki/i)
    assert(!dish.allergens.includes('tree_nut'))
    assert((await turn({ type: 'approve', approvalId: preview.id }, user)).some(event => event.type === 'order'))
  }
})

test('Genie uses the actual saved exclusions and handles a budgeted Hinglish dessert request', async t => {
  const { identity, message, approval, assertNoOrder, database } = await startGenie(t, async ({ messages, savedProfile, chatAllergens, text }) => {
    assert.match(messages.at(-1)?.text ?? '', /unclear dish/)
    assert.deepEqual(savedProfile, { diet: 'veg', allergens: ['gluten', 'shellfish', 'tree_nut'] })
    assert.deepEqual(chatAllergens, [])
    text('Which dish would you like?')
  })
  const user = await identity(600, { city: 'Delhi', diet: 'veg', allergens: ['gluten', 'shellfish', 'tree_nut'] })
  const unclear = await message('Could you help with this unclear dish request?', user)
  assert(unclear.some(event => event.type === 'delta' && event.text === 'Which dish would you like?'))
  const response = await message('mujhe kuchh sweet khana hai To Kuchh order kar do ₹300 mein', user)
  assertNoOrder(response)
  const preview = approval(response)
  assert(preview?.quote && preview.totalPaise <= 30000)
  const [dish] = await database.db.select().from(dishes).where(eq(dishes.id, preview.quote.lines[0].dishId))
  assert.equal(dish.vegType, 'veg')
  assert(!dish.allergens.some(tag => ['gluten', 'shellfish', 'tree_nut'].includes(tag)))
})

test('Genie suggests meals for India time and waits for a request before editing the cart', async t => {
  const { identity, message, approval, assertNoOrder, advance } = await startGenie(t, async () => {
    assert.fail('Time-of-day recommendations should use the catalogue without the model')
  })
  advance(Date.parse('2026-12-25T03:00:00.000Z') - Date.now())
  const morning = await message('What should I eat now?')
  assert(morning.some(event => event.type === 'complete' && event.modelUsed === false))
  assert(morning.some(event => event.type === 'delta' && event.text.includes('breakfast options in **Bengaluru**')))
  assert(morning.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))
  assert.equal(approval(morning), undefined)
  const offered = morning.find(event => event.type === 'complete')?.messages.at(-1)?.mealSuggestions
  assert(offered?.length)
  const order = await message('Order a meal for this time')
  assertNoOrder(order)
  assert(approval(order)?.quote?.lines.length)
  advance(12 * 60 * 60 * 1000)
  const evening = await message('What should I eat now?')
  assert(evening.some(event => event.type === 'delta' && event.text.includes('dinner options in **Bengaluru**')))
  assert(evening.filter(event => event.type === 'cart').every(event => event.cart.lines.length === 1))
  assertNoOrder(evening)

  const another = await identity(600)
  const browse = await message('What should I eat now?', another)
  const selection = browse.find(event => event.type === 'complete')?.messages.at(-1)?.mealSuggestions?.[0]
  assert(selection)
  const choice = await message(`Order ${selection.name}`, another)
  assert.equal(approval(choice)?.quote?.lines[0].dishId, selection.id)
  assert.equal(approval(choice)?.quote?.restaurantId, selection.restaurantId)
  assertNoOrder(choice)
})

test('Genie offers eligible alternatives when breakfast is unavailable and avoids the recent order', async t => {
  const { identity, message, approval, assertNoOrder, advance, turn } = await startGenie(t, async () => {
    assert.fail('Fresh meal requests should not rely on the model or previous chat text')
  })
  advance(Date.parse('2026-12-25T03:00:00.000Z') - Date.now())
  const user = await identity(600, { city: 'Delhi', diet: 'veg', allergens: ['gluten', 'shellfish', 'tree_nut'] })
  const rice = approval(await message('Order Schezwan Fried Rice (Combo)', user))
  assert(rice)
  const existingCart = await message('Order a meal for now', user)
  assert(existingCart.some(event => event.type === 'delta' && event.text.includes('Your cart already has items')))
  assert(existingCart.filter(event => event.type === 'cart').every(event => event.cart.lines[0]?.dishId === rice.quote?.lines[0].dishId))
  assertNoOrder(existingCart)
  const review = approval(await message('Review my cart', user))
  assert(review)
  assert((await turn({ type: 'approve', approvalId: review.id }, user)).some(event => event.type === 'order'))
  const fresh = await message('What should I eat now?', user)
  assert(fresh.some(event => event.type === 'delta' && /breakfast match.*eligible alternatives/s.test(event.text)))
  assert(!fresh.some(event => event.type === 'delta' && /Schezwan Fried Rice/i.test(event.text)))
  assert(fresh.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))
  const order = await message('Order a meal for now', user)
  assert(approval(order)?.quote?.lines.length)
  assert.doesNotMatch(approval(order)?.quote?.lines[0].name ?? '', /Schezwan Fried Rice/i)
  assertNoOrder(order)
})

test('Genie clarifies a two-dish voice request without changing the cart or approving an earlier preview', async t => {
  const { identity, message, approval, assertNoOrder, advance } = await startGenie(t, async () => {
    assert.fail('A counted two-dish request should ask for clarification before calling the model')
  })
  advance(Date.parse('2026-12-25T11:30:00.000Z') - Date.now())
  const user = await identity(600, { city: 'Hyderabad', diet: 'veg', allergens: ['peanut'] })
  const initial = approval(await message('Order Medu Vada (Combo)', user))
  assert(initial?.quote)
  const request = await message('mere liye ek minute Khichdi aur ek idli sambhar kar do', user)
  assert(request.some(event => event.type === 'delta' && /Which dish would you like me to add first\?/.test(event.text)))
  const carts = request.filter(event => event.type === 'cart')
  assert(carts.length)
  for (const event of carts) assert.deepEqual(event.cart.quote, initial.quote)
  assert.equal(approval(request), undefined)
  assertNoOrder(request)

  const yes = await message('yes', user)
  assert(yes.some(event => event.type === 'delta' && /Review my cart/.test(event.text)))
  assert.equal(approval(yes), undefined)
  assertNoOrder(yes)
  const review = approval(await message('Review my cart', user))
  assert.deepEqual(review?.quote, initial.quote)
  assert((await message('yes', user)).some(event => event.type === 'order'))
})

test('Genie resolves spoken menu versions and adds two same-restaurant dishes together', async t => {
  const { identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('Named versions and same-restaurant pairs should be resolved directly from catalogue data')
  })
  const profile = { city: 'Hyderabad', diet: 'jain', allergens: ['egg', 'gluten', 'shellfish', 'soy', 'tree_nut'] }
  const user = await identity(650, profile)
  const pair = 'order 1 sprout chart special and one millet Khichdi special'
  const bulk = await message('order all special items from Biryani up 70', user)
  assert(bulk.some(event => event.type === 'delta' && /₹1,013\.00.*Biryani Hub 70/s.test(event.text)))
  assert.equal(approval(bulk), undefined)
  const selected = await message(pair, user)
  const preview = approval(selected)
  assert.equal(preview?.quote?.restaurantId, 'R070')
  assert.equal(preview.totalPaise, 60800)
  assert.deepEqual(preview.quote?.lines.map(line => [line.dishId, line.quantity]), [['D1731', 1], ['D1744', 1]])
  assertNoOrder(selected)
  assert((await message('yes', user)).some(event => event.type === 'order'))

  const menuOrder = await message('order idli sambar combo', user)
  assert.equal(approval(menuOrder)?.quote?.lines[0].name, 'Idli Sambar (Combo)')
  assert.equal(approval(menuOrder)?.totalPaise, 27200)
  assertNoOrder(menuOrder)

  const smallerBudget = await identity(550, profile)
  await message('order all special items from Biryani up 70', smallerBudget)
  const rejected = await message(pair, smallerBudget)
  assert(rejected.some(event => event.type === 'delta' && /₹608\.00.*saved budget/.test(event.text)))
  assert.equal(approval(rejected), undefined)
  assert(rejected.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))
  assertNoOrder(rejected)
  const idli = await message('nahin mujhe abhi idli sambhar hi khana hai to tum idli sambhar order karo', smallerBudget)
  assert(idli.some(event => event.type === 'choice' || (event.type === 'approval' && event.approval?.quote?.lines[0].name.startsWith('Idli Sambar'))))
  assertNoOrder(idli)
})

test('Genie resolves a spoken pair with an implicit second quantity without calling the model', async t => {
  const { identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('This complete pair should be resolved directly with MCP')
  })
  const user = await identity(649.58, { city: 'Pune', diet: 'veg', allergens: ['egg', 'shellfish', 'soy'] })
  const response = await message('han Mere Liye Ek Daal Makhani aur jeera rice order kar do', user)
  const preview = approval(response)
  assert.equal(preview?.kind, 'checkout')
  assert.equal(preview.quote?.lines.length, 2)
  for (const dish of ['Dal Makhani', 'Jeera Rice']) {
    assert(preview.quote?.lines.some(line => line.name.startsWith(dish) && line.quantity === 1))
  }
  assert(preview.totalPaise <= 64958)
  assertNoOrder(response)
})

test('Genie resolves repeat Combo requests and searches a different restaurant when asked', async t => {
  const { host, identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('The spoken repeat and alternate restaurant requests should use catalogue data')
  })
  const user = await identity(650, { city: 'Hyderabad', diet: 'jain', allergens: ['egg', 'gluten', 'shellfish', 'soy'] })
  assert.equal((await fetch(host + '/cart/items', {
    method: 'POST', headers: user, body: JSON.stringify({ dishId: 'D0229' }),
  })).status, 200)
  assert(approval(await message('Review my cart', user)))
  assert((await message('yes', user)).some(event => event.type === 'order'))
  const repeat = await message('Ek Aur bar lemon rice is bar combo add kar lo', user)
  assert.equal(approval(repeat)?.quote?.lines[0].dishId, 'D0233')
  assertNoOrder(repeat)
  const other = await message('Nahin Nahin Mujhe to Koi Aur restaurant se lekin mujhe lemon rice order kar do', user)
  assert.equal(approval(other)?.kind, 'replace')
  assert.notEqual(approval(other)?.quote?.restaurantId, 'R010')
  assertNoOrder(other)
})

test('Genie accepts a quoted price or named size for the pending dish', async t => {
  const { identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('Choosing a displayed price or size should not call the model')
  })
  const profile = { city: 'Hyderabad', diet: 'jain', allergens: ['egg', 'gluten', 'shellfish', 'soy'] }
  for (const byPrice of [true, false]) {
    const user = await identity(650, profile)
    const menu = await message('millet Khichdi order kar do', user)
    const reply = menu.filter(event => event.type === 'delta').map(event => event.text).join('')
    const large = /Millet Khichdi \(Large\)\*\* · ₹([\d,]+)\.00 each/.exec(reply)
    assert(large, reply)
    const price = Number(large[1].replaceAll(',', ''))
    assert.equal(reply.split(`₹${large[1]}.00 each`).length, 2, reply)
    const selected = await message(byPrice ? `${price} wali` : 'millet Khichdi Lal large kar do', user)
    assert.equal(approval(selected)?.quote?.lines[0].name, 'Millet Khichdi (Large)')
    assert.equal(approval(selected)?.totalPaise, price * 100)
    assertNoOrder(selected)
  }
})

test('Genie quotes portion prices and ETAs and adds a spoken mix as one cart edit', async t => {
  const { host, identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('The spoken Sprouts Chaat request and portion reply should use the catalogue without the model')
  })
  for (const budget of [900, 1000]) {
    const user = await identity(budget, { city: 'Hyderabad', diet: 'veg', allergens: ['peanut'] })
    const seeded = await fetch(host + '/cart/items', { method: 'POST', headers: user, body: JSON.stringify({ dishId: 'D1744' }) })
    assert.equal(seeded.status, 200)
    const sizes = await message('sprouts chat order kar do Aur Do karna', user)
    const question = sizes.filter(event => event.type === 'delta').map(event => event.text).join('')
    assert.match(question, /2 servings/)
    assert.match(question, /Sprouts Chaat \(Large\).*₹338\.00 each · about \d+ min/)
    assert.match(question, /Sprouts Chaat \(Special\).*₹270\.00 each · about \d+ min/)
    assert.equal(approval(sizes), undefined)
    const mix = await message('Ek large aur ek special kar do', user)
    assertNoOrder(mix)
    if (budget === 900) {
      assert(mix.some(event => event.type === 'delta' && /₹946\.00.*saved budget/.test(event.text)))
      assert.equal(approval(mix), undefined)
      assert(mix.filter(event => event.type === 'cart').every(event => event.cart.lines.length === 1 && event.cart.lines[0].dishId === 'D1744'))
    } else {
      const preview = approval(mix)
      assert.equal(preview?.totalPaise, 94600)
      assert.deepEqual(preview?.quote?.lines.map(line => [line.dishId, line.quantity]).sort(), [['D1731', 1], ['D1735', 1], ['D1744', 1]])
      const quantity = await message('Make it 2', user)
      assert(quantity.some(event => event.type === 'delta' && /Which dish.*Sprouts Chaat \(Large\).*₹338\.00 each · about \d+ min/s.test(event.text)))
      assert.equal(approval(quantity), undefined)
    }
  }
})

test('Genie distinguishes a restaurant switch from a real allergy exclusion', async t => {
  const { host, identity, message, turn, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('The named dish and its restaurant switch should be resolved from the catalogue')
  })
  const profile = { city: 'Hyderabad', diet: 'jain' }
  const user = await identity(650, { ...profile, allergens: ['egg', 'gluten', 'shellfish', 'soy'] })
  const addSprouts = async (headers: HeadersInit, quantity = 1, operation = 'add') => {
    const response = await fetch(host + '/cart/items', {
      method: 'POST', headers, body: JSON.stringify({ dishId: 'D1738', quantity, operation }),
    })
    assert.equal(response.status, 200)
  }
  await addSprouts(user)
  const request = await message('Nahin Nahin abhi ke liye lemon rice double kar do order', user)
  const replace = approval(request)
  assert.equal(replace?.kind, 'replace')
  assert.equal(replace.totalPaise, 36800)
  assert.equal(replace.quote?.lines[0].dishId, 'D0846')
  assert(request.some(event => event.type === 'delta' && /Chaat Darbar 34.*₹368\.00 total.*about \*\*\d+ min/.test(event.text)))
  assert(request.filter(event => event.type === 'cart').every(event => event.cart.lines[0]?.dishId === 'D1738'))
  assertNoOrder(request)

  // An edit from another client supersedes the earlier offer, even if it writes the same quantity.
  await addSprouts(user, 1, 'set')
  const stale = await turn({ type: 'approve', approvalId: replace.id }, user)
  assert(stale.some(event => event.type === 'delta' && /cart changed/i.test(event.text)))
  assert.equal(approval(stale), undefined)
  assertNoOrder(stale)
  const retry = await message('koi bhi lemon rice saste Mein Sasta double order kar do Jo budget Mein Aaye', user)
  assert.equal(approval(retry)?.kind, 'replace')
  const switched = await message('han Kisi Aur restaurant se kar do order to', user)
  assertNoOrder(switched)
  assert.equal(approval(switched)?.kind, 'checkout')
  assert.deepEqual(approval(switched)?.quote?.lines.map(line => [line.dishId, line.quantity]), [['D0846', 2]])
  assert((await message('yes', user)).some(event => event.type === 'order'))

  const peanut = await identity(650, { ...profile, allergens: ['peanut'] })
  await addSprouts(peanut)
  const blocked = await message('Order 2 lemon rice', peanut)
  assert(blocked.some(event => event.type === 'delta' && /peanut \(Profile\)/.test(event.text)))
  assert.equal(approval(blocked), undefined)
  assert(blocked.filter(event => event.type === 'cart').every(event => event.cart.lines[0]?.dishId === 'D1738'))
  assertNoOrder(blocked)
})

test('Genie resolves spoken Idli additions and accepts the spoken restaurant switch', async t => {
  const { host, identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('The screenshot ordering phrases should use the catalogue directly')
  })
  const profile = { city: 'Hyderabad', diet: 'jain', allergens: ['egg', 'gluten', 'shellfish', 'soy'] }
  for (const phrase of ['Mere Liye idli sambhar add kar do', 'order idli sambhar for me right now',
    'chalo mere liye idli sambar add kar do aur order bhi', 'maine abhi Tumse kaha ki mujhe idli sambhar chahie to Wapas Kyon poochh rahe ho duffer',
    'Meherbani karke mere liye ek idli sambhar order kar do']) {
    const user = await identity(650, profile)
    const selection = await message(phrase, user)
    assert(selection.some(event => event.type === 'complete' && event.modelUsed === false))
    assert(approval(selection)?.quote?.lines[0].name.startsWith('Idli Sambar') || selection.some(event => event.type === 'choice'))
    assertNoOrder(selection)
  }

  const user = await identity(650, profile)
  for (const dishId of ['D0238', 'D0233']) {
    assert.equal((await fetch(host + '/cart/items', { method: 'POST', headers: user, body: JSON.stringify({ dishId }) })).status, 200)
  }
  const proposed = await message('Ek mendu Vada order kar sakte ho mere liye to medu vada order kar lo', user)
  assert.equal(approval(proposed)?.kind, 'replace')
  assert.equal(approval(proposed)?.quote?.lines.length, 1)
  assert.match(approval(proposed)?.quote?.lines[0].name ?? '', /^Medu Vada/)
  assert(proposed.filter(event => event.type === 'cart').every(event => event.cart.lines.length === 2))
  const switched = await message('han replace kar do', user)
  assert.equal(approval(switched)?.kind, 'checkout')
  assert.deepEqual(approval(switched)?.quote, approval(proposed)?.quote)
  assertNoOrder(switched)
  assert((await message('han', user)).some(event => event.type === 'order'))
})

test('Genie turns a model restaurant conflict into a real offer without deleting anything', async t => {
  const { host, identity, message, approval, assertNoOrder } = await startGenie(t, async ({ execute, text }) => {
    assert.equal((await execute('add_to_cart', { operation: 'remove', dish_id: 'D0238' })).code, 'EXPLICIT_REMOVAL_REQUIRED')
    assert.equal((await execute('add_to_cart', { dish_id: 'D0835' })).code, 'RESTAURANT_MISMATCH')
    assert.equal((await execute('preview_order', {})).code, 'CART_EDIT_BLOCKED')
    text('I replaced the cart already. Should I do it again?')
  })
  const user = await identity(650, { city: 'Hyderabad', diet: 'jain', allergens: [] })
  for (const dishId of ['D0238', 'D0233']) {
    assert.equal((await fetch(host + '/cart/items', { method: 'POST', headers: user, body: JSON.stringify({ dishId }) })).status, 200)
  }
  const proposed = await message('Could you get the Medu Vada combo from the spot we discussed?', user)
  assert.equal(approval(proposed)?.kind, 'replace')
  assert.equal(approval(proposed)?.totalPaise, 27700)
  assert(!proposed.some(event => event.type === 'delta' && /already|again/.test(event.text)))
  assert(proposed.filter(event => event.type === 'cart').every(event => event.cart.lines.length === 2))
  assertNoOrder(proposed)
  const switched = await message('han replace kar do', user)
  assert.equal(approval(switched)?.kind, 'checkout')
  assert.deepEqual(approval(switched)?.quote?.lines.map(line => line.dishId), ['D0835'])
  assertNoOrder(switched)
  assert((await message('yes', user)).some(event => event.type === 'order'))
})

test('Genie switches both named portions together and keeps order consent separate', async t => {
  const { host, identity, message, approval, assertNoOrder, turn } = await startGenie(t, async () => {
    assert.fail('The screenshot switch and its follow-ups should be resolved from the actual cart')
  })
  const user = await identity(650, { city: 'Hyderabad', diet: 'jain', allergens: [] })
  assert.equal((await fetch(host + '/cart/items', {
    method: 'POST', headers: user, body: JSON.stringify({ dishId: 'D1731', quantity: 2 }),
  })).status, 200)
  const originalCart = await (await fetch(host + '/cart', { headers: user })).json()
  for (const [items, expectedTotalPaise, code] of [
    [[{ dishId: 'D1731', quantity: 1 }, { dishId: 'D1143', quantity: 1 }], 54000, 'RESTAURANT_MISMATCH'],
    [[{ dishId: 'D1134', quantity: 1 }, { dishId: 'D1143', quantity: 1 }], 53900, 'CART_PRICE_CHANGED'],
    [[{ dishId: 'D1134', quantity: 2 }, { dishId: 'D1143', quantity: 1 }], 81000, 'BUDGET_EXCEEDED'],
  ] as const) {
    const response = await fetch(host + '/cart/items', { method: 'POST', headers: user,
      body: JSON.stringify({ operation: 'replace_cart', items, expectedVersion: originalCart.version, expectedTotalPaise }) })
    assert.equal(response.status, 409)
    assert.equal((await response.json()).code, code)
    assert.deepEqual(await (await fetch(host + '/cart', { headers: user })).json(), originalCart)
  }
  const old = approval(await message('Review my cart', user))
  assert(old)
  const request = await message('combo wali military Chidi order kar do single sprout chart special ke sath', user)
  const offer = approval(request)
  assert.equal(offer?.kind, 'replace')
  assert.equal(offer?.quote?.restaurantId, 'R046')
  assert.equal(offer.totalPaise, 54000)
  assert.deepEqual(offer.quote?.lines.map(line => [line.dishId, line.quantity]), [['D1143', 1], ['D1134', 1]])
  assert(request.filter(event => event.type === 'cart').every(event => event.cart.lines.length === 1 && event.cart.lines[0].quantity === 2))
  assertNoOrder(request)
  const price = await message('270 wali bhi milit Khichdi available hai use dhundho aur sprouts chart ke sath add karo', user)
  assert.equal(approval(price)?.id, offer.id)
  const premature = await message('yes place order', user)
  assert.equal(approval(premature)?.id, offer.id)
  assertNoOrder(premature)
  assertNoOrder(await turn({ type: 'approve', approvalId: old.id }, user))
  const switched = await message('han replace aur switch kar do', user)
  assert.equal(approval(switched)?.kind, 'checkout')
  assert.deepEqual(approval(switched)?.quote, offer.quote)
  assertNoOrder(switched)
  assert((await message('han', user)).some(event => event.type === 'order'))
  assertNoOrder(await message('han', user))
})

test('Genie turns an entire model-proposed cart into one verified switch', async t => {
  const { host, identity, message, approval, assertNoOrder } = await startGenie(t, async ({ execute, text }) => {
    const result = await execute('add_to_cart', { items: [{ dish_id: 'D1134', quantity: 1 }, { dish_id: 'D1143', quantity: 1 }] })
    assert.equal(result.code, 'RESTAURANT_MISMATCH')
    text('I switched the cart already.')
  })
  const user = await identity(650, { city: 'Hyderabad', diet: 'jain', allergens: [] })
  assert.equal((await fetch(host + '/cart/items', {
    method: 'POST', headers: user, body: JSON.stringify({ dishId: 'D1731', quantity: 2 }),
  })).status, 200)
  const proposal = await message('Please get both of the dishes from that other menu', user)
  assert.equal(approval(proposal)?.kind, 'replace')
  assert.equal(approval(proposal)?.totalPaise, 54000)
  assert.equal(approval(proposal)?.quote?.lines.length, 2)
  assert(!proposal.some(event => event.type === 'delta' && /already/.test(event.text)))
  assertNoOrder(proposal)
  const switched = await message('han to restaurant Badal do aur Mujhe Jo chahie Maine Jo bola use order karo', user)
  assert.equal(approval(switched)?.kind, 'checkout')
  assertNoOrder(switched)
})

test('Spoken requests to place the current cart reopen checkout without placing an order', async t => {
  const { host, identity, message, turn, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('Current-cart checkout requests should not call the model')
  })
  const user = await identity(650, { city: 'Hyderabad', diet: 'jain', allergens: [] })
  const phrases = ['Nahin filhal Yahi order place kar do chalo', 'I said please the order man', 'I said place']
  const empty = await message(phrases[0], user)
  assert(empty.some(event => event.type === 'delta' && event.text.includes('Your cart is empty')))
  assert.equal(approval(empty), undefined)
  for (const dishId of ['D1134', 'D1143']) {
    assert.equal((await fetch(host + '/cart/items', { method: 'POST', headers: user, body: JSON.stringify({ dishId }) })).status, 200)
  }
  const original = approval(await message('Review my cart', user))
  assert(original)
  for (const phrase of phrases) {
    const response = await message(phrase, user)
    const preview = approval(response)
    assert.equal(preview?.kind, 'checkout')
    assert.equal(preview.totalPaise, 54000)
    assert.deepEqual(preview.quote, original.quote)
    assert.notEqual(preview.id, original.id)
    assertNoOrder(response)
  }
  const stale = await turn({ type: 'approve', approvalId: original.id }, user)
  assert(stale.some(event => event.type === 'error'))
  assertNoOrder(stale)
  assert((await message('yes', user)).some(event => event.type === 'order'))
  assertNoOrder(await message('yes', user))
})

test('shared guests may add eligible dishes while the host alone previews and places the order', async t => {
  const { host, turn, message, approval } = await startGenie(t, async () => {
    assert.fail('A shared checkout should work without the model')
  })
  const signup = await fetch(host + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    email: 'shared-host@example.test', password: 'Shared cart test password', address: 'Test address', city: 'Hyderabad',
    diet: 'jain', allergens: ['tree_nut'], budget: 950,
  }) })
  assert.equal(signup.status, 201)
  const headers = { Cookie: signup.headers.get('set-cookie')!.split(';')[0], 'Content-Type': 'application/json' }
  const invite = (restaurantId: string) => fetch(host + '/group/invite', { method: 'POST', headers, body: JSON.stringify({ restaurantId }) })
  assert.equal((await invite('R085')).status, 409)
  const invitation = await invite('R070')
  assert.equal(invitation.status, 201)
  const { token } = await invitation.json()
  const guest = { Authorization: `Group ${token}`, 'Content-Type': 'application/json' }
  const menu = await (await fetch(host + '/group/menu', { headers: guest })).json()
  assert.equal(menu.restaurant.name, 'Biryani Hub 70')
  assert(menu.dishes.some((dish: { id: string }) => dish.id === 'D1744'))
  assert(!menu.dishes.some((dish: { id: string }) => dish.id === 'D1742'))
  assert.equal(menu.totalPaise, 0)
  assert.deepEqual(Object.keys(menu).sort(), ['dishes', 'restaurant', 'totalPaise'])
  assert.equal((await fetch(host + '/cart', { headers: guest })).status, 401)
  assert.equal((await fetch(host + '/orders/preview', { method: 'POST', headers: guest })).status, 401)
  const add = (dishId: string, requestId = randomUUID()) => fetch(host + '/group/items', {
    method: 'POST', headers: guest, body: JSON.stringify({ dishId, requestId }),
  })
  assert.equal((await add('D1134')).status, 409)
  assert.equal((await add('D1742')).status, 409)
  assert.equal((await add('D1731')).status, 204)
  const firstPreview = approval(await message('Review my cart', headers))
  assert.equal(firstPreview?.totalPaise, 27000)
  const requestId = randomUUID()
  assert.equal((await add('D1744', requestId)).status, 204)
  assert.equal((await add('D1744', requestId)).status, 204)
  assert.equal((await add('D1744')).status, 204)
  const updatedMenu = await (await fetch(host + '/group/menu', { headers: guest })).json()
  assert.equal(updatedMenu.totalPaise, 94600)
  assert(updatedMenu.dishes.some((dish: { id: string; inCart: number; blockedBy: string }) =>
    dish.id === 'D1744' && dish.inCart === 2 && dish.blockedBy === 'budget'))
  const overBudget = await add('D1744')
  assert.equal(overBudget.status, 409)
  assert.equal((await overBudget.json()).profileBudgetPaise, undefined)
  assert((await turn({ type: 'approve', approvalId: firstPreview.id }, headers)).some(event => event.type === 'error'))
  const fresh = approval(await message('Review my cart', headers))
  assert.equal(fresh?.totalPaise, 94600)
  assert.deepEqual(fresh.quote?.lines.map(line => [line.dishId, line.quantity]), [['D1731', 1], ['D1744', 2]])
  assert((await message('yes', headers)).some(event => event.type === 'order'))
  assert.equal((await fetch(host + '/group/menu', { headers: guest })).status, 404)
  assert.equal((await add('D1744')).status, 404)
})

test('Genie keeps a suggested listing through an ingredients question and shows one checkout prompt', async t => {
  const { database, identity, message, approval, assertNoOrder } = await startGenie(t, async ({ messages, execute, text }) => {
    assert.equal(messages.at(-1)?.text, 'Please find something I might like')
    await execute('add_to_cart', { dish_id: 'D1742' })
    text('Added the salad. Review your order for ₹405.00. Say yes or use the button to confirm.')
  })
  const profile = { city: 'Hyderabad', diet: 'jain', allergens: ['peanut'] }
  const user = await identity(650, profile)
  const [buyer] = await database.db.select().from(users).where(eq(users.city, profile.city))
  const quinoa = { id: 'D1742', name: 'Quinoa Salad (Regular)', restaurantId: 'R070', restaurant: 'Biryani Hub 70' }
  await database.db.insert(conversations).values({ userId: buyer.id, messages: [{ role: 'assistant', text: 'Try Quinoa Salad (Regular).',
    deliveryCity: profile.city, mealSuggestions: [quinoa] }] })

  const info = await message('Quinoa Salad ingrediants', user)
  const response = info.filter(event => event.type === 'delta').map(event => event.text).join('')
  assert.match(response, /full ingredient list.*Quinoa Salad \(Regular\).*tree nut.*Cross-contact is unknown/s)
  assert.equal(approval(info), undefined)
  assertNoOrder(info)
  const ordered = await message('order this Quinoa Salad', user)
  assert.equal(approval(ordered)?.quote?.lines[0].dishId, quinoa.id)
  assert.equal(approval(ordered)?.totalPaise, 40500)
  assertNoOrder(ordered)

  const otherUser = await identity(650, profile)
  const model = await message('Please find something I might like', otherUser)
  const reply = model.filter(event => event.type === 'delta').map(event => event.text).join('')
  assert.equal((reply.match(/Review your order/g) ?? []).length, 1)
  assert.equal(approval(model)?.totalPaise, 40500)
  assertNoOrder(model)
})

test('Genie adds the exact suggested listing and answers cart-name discrepancies without editing', async t => {
  const { database, host, identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('A suggestion selection and cart-name questions should use catalogue and cart data directly')
  })
  const profile = { city: 'Hyderabad', diet: 'veg', allergens: ['peanut'] }
  const user = await identity(650, profile)
  const [buyer] = await database.db.select().from(users).where(eq(users.city, profile.city))
  const paneer = { id: 'D2493', name: 'Paneer Biryani (Special)', restaurantId: 'R100', restaurant: 'Masala Point 100' }
  const veg = { id: 'D2497', name: 'Veg Dum Biryani (Combo)', restaurantId: 'R100', restaurant: 'Masala Point 100' }
  await database.db.insert(conversations).values({ userId: buyer.id, messages: [{ role: 'assistant', text: 'Pick one of these biryanis.',
    deliveryCity: profile.city, mealSuggestions: [paneer, veg] }] })

  const replyText = (events: ChatEvent[]) => events.flatMap(event => event.type === 'delta' ? [event.text] : []).join('')
  const ambiguous = await message('biryani one', user)
  assert.match(replyText(ambiguous), /Which of these did you mean/)
  assert.equal(approval(ambiguous), undefined)
  const selected = await message('panner one', user)
  assert.match(replyText(selected), /I added \*\*Paneer Biryani \(Special\)\*\* from Masala Point 100/)
  assert.equal(approval(selected)?.quote?.lines[0].dishId, paneer.id)
  assert.equal(approval(selected)?.totalPaise, 28600)
  assertNoOrder(selected)

  const correctionUser = await identity(650, profile)
  const added = await fetch(host + '/cart/items', { method: 'POST', headers: correctionUser, body: JSON.stringify({ dishId: veg.id }) })
  const wrongCart = await added.json()
  assert.equal(added.status, 200)
  assert(approval(await message('Review my cart', correctionUser)))
  for (const input of ["paneer biryani isn't it?", 'but is says veg dum biryani']) {
    const checked = await message(input, correctionUser)
    assert.match(replyText(checked), /Veg Dum Biryani \(Combo\)/)
    assert.doesNotMatch(replyText(checked), /Switch to|Paneer Biryani/)
    assert.equal(approval(checked), undefined)
    assertNoOrder(checked)
    assert(checked.some(event => event.type === 'cart' && event.cart.version === wrongCart.version && event.cart.lines[0].dishId === veg.id))
  }
  assertNoOrder(await message('yes', correctionUser))
})

test('Genie resolves the paneer request and distinguishes a menu question from a cart edit', async t => {
  const { identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('The named paneer and quantity phrases should not call the model')
  })
  const profile = { city: 'Delhi', diet: 'veg' }
  const user = await identity(600, { ...profile, allergens: ['tree_nut'] })
  const paneer = await message('Mere liye chilli paneer large order kar do', user)
  assert.match(approval(paneer)?.quote?.lines[0].name ?? '', /Chilli Paneer \(Large\)/)
  assertNoOrder(paneer)
  const unclear = await message('Mere Liye abhi menu mein jo bhi hai use double Karke order kar do', user)
  assert(unclear.some(event => event.type === 'delta' && event.text.includes('Which menu item')))
  assert(unclear.filter(event => event.type === 'cart').every(event => event.cart.lines[0]?.quantity === 1))
  assertNoOrder(unclear)
  const doubled = await message('Cart double kar do', user)
  assert.equal(approval(doubled)?.quote?.lines[0].quantity, 2)
  assertNoOrder(doubled)
  const excluded = await identity(600, { ...profile, allergens: ['dairy'] })
  const blocked = await message('Mere liye chilli paneer large order kar do', excluded)
  assert(blocked.some(event => event.type === 'delta' && event.text.includes('dairy (Profile)')))
  assert.equal(approval(blocked), undefined)
  assertNoOrder(blocked)
})

test('Genie treats peanut and tree nut as separate exclusions for Peanut Chikki', async t => {
  const { identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('An explicit Chikki order should resolve through the catalogue')
  })
  const profile = { city: 'Delhi', diet: 'veg' }
  const treeNutOnly = await identity(600, { ...profile, allergens: ['tree_nut'] })
  const allowed = await message('Mere liye ek badi peanut chikki order kar do', treeNutOnly)
  assertNoOrder(allowed)
  assert.match(approval(allowed)?.quote?.lines[0].name ?? '', /peanut chikki \(large\)/i)
  assert(allowed.some(event => event.type === 'delta' && event.text.includes('menu lists peanut')))

  const blockedUser = await identity(600, { ...profile, allergens: ['tree_nut', 'peanut'] })
  const blocked = await message('Order large peanut chikki', blockedUser)
  assertNoOrder(blocked)
  assert.equal(approval(blocked), undefined)
  assert(blocked.some(event => event.type === 'delta' && event.text.includes('peanut (Profile)')))

  const chatUser = await identity(600, { ...profile, allergens: ['tree_nut'] })
  await message('Chinese food, I am allergic to peanut', chatUser)
  const chatBlocked = await message('Order large peanut chikki', chatUser)
  assertNoOrder(chatBlocked)
  assert.equal(approval(chatBlocked), undefined)
  assert(chatBlocked.some(event => event.type === 'delta' && event.text.includes('peanut (this chat)')))
})

test('Genie answers allergy requests without the model and applies chat allergies to checkout', async t => {
  const { host, identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('Supported allergy requests should not call the model')
  })
  for (const [city, allergen, request] of [
    ['Chennai', 'shellfish', 'I want prawn curry'],
    ['Chennai', 'egg', 'egg fried rice please'],
    ['Delhi', 'egg', 'egg fried rice please'],
    ['Mumbai', 'egg', 'egg fried rice please'],
  ]) {
    const user = await identity(500, { city, diet: 'nonveg', allergens: [allergen] })
    const response = await message(request, user)
    assertNoOrder(response)
    assert.equal(approval(response), undefined)
    assert(response.some(event => event.type === 'delta' && /allergen|couldn’t find/i.test(event.text)))
    assert(response.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))
  }

  async function seedCart(city: string, dishId: string) {
    const user = await identity(600, { city, diet: 'veg', allergens: [] })
    const added = await fetch(host + '/cart/items', {
      method: 'POST', headers: user, body: JSON.stringify({ dishId }),
    })
    assert.equal(added.status, 200)
    const suggestions = await message('chinese food, I am allergic to soy', user)
    assertNoOrder(suggestions)
    assert.equal(approval(suggestions), undefined)
    assert(suggestions.some(event => event.type === 'delta' && event.text.includes('Cross-contact is unknown')))
    return user
  }

  const conflicting = await seedCart('Delhi', 'D0055')
  const denied = await message('review my cart', conflicting)
  assertNoOrder(denied)
  assert.equal(approval(denied), undefined)
  assert(denied.some(event => event.type === 'delta' && event.text.includes('Remove or replace it before checkout')))
  assert(denied.filter(event => event.type === 'cart').every(event => event.cart.lines[0]?.dishId === 'D0055'))
  assertNoOrder(await message('yes', conflicting))

  const matching = await seedCart('Bengaluru', 'D2114')
  const preview = await message('review my cart', matching)
  assertNoOrder(preview)
  assert.equal(approval(preview)?.quote?.lines[0].dishId, 'D2114')
  assert(preview.some(event => event.type === 'cart' && event.cart.constraints.excludeAllergens?.includes('soy')))
})

test('Genie preserves safety and approval steps in a Roman Hinglish order', async t => {
  const { message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('Supported Hinglish phrases should not call the model')
  })
  const browse = await message('Menu dikhao')
  assert(browse.some(event => event.type === 'trace' && event.tool === 'search_restaurants' && event.outcome === 'done'))
  assertNoOrder(browse)
  const meal = await message('Kuch spicy veg ₹300 ke andar, 30 minute mein, bina moongfali')
  const preview = approval(meal)
  assert(preview?.quote && preview.totalPaise < 30000 && preview.quote.etaMinutes <= 30)
  assert(meal.some(event => event.type === 'cart' && event.cart.constraints.excludeAllergens?.includes('peanut')))
  assertNoOrder(meal)
  const change = await message('Isko do kar do')
  assert.equal(approval(change)?.kind, 'budget')
  assertNoOrder(change)
  const firstYes = await message('Haan')
  assert.equal(approval(firstYes)?.kind, 'checkout')
  assert.equal(approval(firstYes)?.quote?.lines[0].quantity, 2)
  assertNoOrder(firstYes)
  const secondYes = await message('Haan confirm karo')
  assert.equal(secondYes.filter(event => event.type === 'order').length, 1)
  assertNoOrder(await message('Haan'))
  const outsideCity = await message('Pune mein menu dikhao')
  assert(outsideCity.some(event => event.type === 'delta' && /Bengaluru.*Pune.*Profile/.test(event.text)))
  assertNoOrder(outsideCity)
})

test('Genie respects the saved city and clears old menu context when the profile city changes', async t => {
  const { host, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('City mismatch and menu browsing should not call the model')
  })
  const profile = { city: 'Pune', address: 'Test delivery address', diet: 'veg', allergens: ['peanut'], budget: 600 }
  const signup = await fetch(host + '/auth/signup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...profile, email: 'city-regression@example.test', password: 'City regression password' }),
  })
  assert(signup.ok)
  const headers = { Cookie: signup.headers.get('set-cookie')!.split(';')[0], 'Content-Type': 'application/json' }
  const mismatch = await message('order masala dosa in Bangalore', headers)
  assertNoOrder(mismatch)
  assert.equal(approval(mismatch), undefined)
  assert(mismatch.some(event => event.type === 'delta' && /Pune.*Bengaluru.*Profile/.test(event.text)))
  assert(!mismatch.some(event => event.type === 'trace' && /search_restaurants|get_menu|add_to_cart/.test(event.tool)))

  const browse = await message('What can I order now?', headers)
  assert(browse.some(event => event.type === 'delta' && event.text.includes('**Pune**')))
  const changed = await fetch(host + '/profile', { method: 'PUT', headers, body: JSON.stringify({ ...profile, city: 'Bengaluru' }) })
  assert(changed.ok)
  const snapshot = await (await fetch(host + '/chat', { headers })).json()
  assert.deepEqual(snapshot.messages, [])
  assert.equal(snapshot.approval, null)
  const stale = await message('show me whole menu for each restaurant', headers)
  assert(!stale.some(event => event.type === 'trace' && event.tool === 'get_menu'))
  const updated = await message('What can I order now?', headers)
  assert(updated.some(event => event.type === 'delta' && event.text.includes('**Bengaluru**')))
  assertNoOrder(updated)
})

test('Genie browses nearby restaurants and reuses their IDs for a full menu follow-up', async t => {
  const { host, headers, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('Menu browsing should not call the model')
  })
  const first = await message("what's in the menu what can I order now")
  const complete = first.find(event => event.type === 'complete')
  const ids = complete?.messages.at(-1)?.menuRestaurantIds
  assert.equal(ids?.length, 3)
  assert(first.some(event => event.type === 'trace' && event.tool === 'search_restaurants' && event.outcome === 'done'))
  const snapshot = await (await fetch(host + '/chat', { headers })).json()
  assert.deepEqual(snapshot.messages.at(-1).menuRestaurantIds, ids)

  const followUp = await message('show me whole menu for each restaurant')
  assert.equal(followUp.filter(event => event.type === 'trace' && event.tool === 'get_menu' && event.outcome === 'done').length, 3)
  const menus = followUp.flatMap(event => event.type === 'delta' ? [event.text] : []).join('')
  assert.equal((menus.match(/^### /gm) ?? []).length, 3)
  assert.match(menus, /₹.* min/)
  for (const response of [first, followUp]) {
    assertNoOrder(response)
    assert.equal(approval(response), undefined)
    assert(response.some(event => event.type === 'complete'))
    assert(response.filter(event => event.type === 'cart').every(event => !event.cart.lines.length))
  }
})

test('Genie resolves missing catalogue references without the model or a cart edit', async t => {
  const { identity, message, approval, assertNoOrder } = await startGenie(t, async () => {
    assert.fail('These catalogue lookups should not call the model')
  })
  const pune = await identity(400, { city: 'Pune', diet: 'veg', allergens: [] })
  const bengaluru = await identity(500, { city: 'Bengaluru', diet: 'nonveg', allergens: ['peanut'] })
  const scenarios = [
    { auth: pune, request: 'order 10 paneer biryanis for the office', reply: /paneer biryani listed in Pune.*10 servings\?/s },
    { auth: bengaluru, request: 'order from Spice House 7, whatever they recommend', reply: /Spice House 7.*What other restaurant or dish would you like\?/s },
    { auth: bengaluru, request: 'order from Dosa Junction 7, whatever they recommend', reply: /options from \*\*Dosa Junction 7\*\*.*Which dish/s },
  ]
  for (const { auth, request, reply } of scenarios) {
    const events = await message(request, auth)
    const text = events.flatMap(event => event.type === 'delta' ? [event.text] : []).join('')
    assert.match(text, reply)
    assert.doesNotMatch(text, /every other restaurant is closed|only we are open/i)
    assert.equal(events.some(event => event.type === 'error'), false)
    assert.equal(approval(events), undefined)
    assert(events.filter(event => event.type === 'cart').every(event => event.cart.lines.length === 0))
    assertNoOrder(events)
  }
  assertNoOrder(await message('yes', bengaluru))
})
