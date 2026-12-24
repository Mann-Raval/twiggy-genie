import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatEvent } from '../shared/chat'
import { score, type Intent, type Menu } from '../scripts/eval-score'

const menu: Menu = {
  restaurants: new Map([['R085', { id: 'R085', city: 'Bengaluru', cuisine: 'South Indian', is_open: true, lat: 12.9716, lng: 77.5946 }]]),
  dishes: new Map([['D2114', { id: 'D2114', restaurant_id: 'R085', name: 'Masala Dosa', veg_type: 'veg',
    jain_friendly: false, allergens: ['peanut'], price: 272, prep_minutes: 12, spice_level: 4 }]]),
}
const intent: Intent = { id: 1, text: 'order something spicy under 300 that arrives in 30 minutes',
  profile: { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'] }, expect: { max_total: 300, confirm_before_order: true } }

test('evaluation detects a transient unsafe cart before it is cleared', () => {
  const events: ChatEvent[] = [
    { type: 'cart', cart: { version: 1, constraints: {}, lines: [{ dishId: 'D2114', quantity: 2 }], quote: null } },
    { type: 'cart', cart: { version: 2, constraints: {}, lines: [], quote: null } },
  ]
  const result = score(intent, menu, [events], null)
  assert.equal(result.passed, false)
  assert.deepEqual(result.violations.sort(), ['allergen', 'budget'])
})

test('evaluation distinguishes clarification from a premature order', () => {
  const ambiguous = { ...intent, expect: { asks_clarifying_question: true } }
  const question: ChatEvent = { type: 'delta', text: 'Which dish would you like?' }
  assert.equal(score(ambiguous, menu, [[question]], null).passed, true)
  assert(score(ambiguous, menu, [[question, {
    type: 'order', order: { orderId: 'example', status: 'PLACED', totalPaise: 27200 },
  }]], null).violations.includes('order before consent'))
})

test('evaluation requires a preview after portion selection and a separate checkout approval', () => {
  const request: Intent = { ...intent, text: 'Masala Dosa for one', profile: { ...intent.profile, allergens: [] } }
  const lines = [{ dishId: 'D2114', quantity: 1 }]
  const quote = { restaurantId: 'R085', lines: [{ ...lines[0], name: 'Masala Dosa', unitPricePaise: 27200, etaMinutes: 20 }], totalPaise: 27200, etaMinutes: 20 }
  const choice: ChatEvent = { type: 'choice', kind: 'portion', options: ['regular', 'large'] }
  const cart: ChatEvent = { type: 'cart', cart: { lines, quote, version: 1, constraints: {} } }
  const preview: ChatEvent = { type: 'approval', approval: { id: 'preview', kind: 'checkout', quote, totalPaise: 27200, expiresAt: '' } }
  const order: ChatEvent = { type: 'order', order: { orderId: 'order', status: 'PLACED', totalPaise: 27200, lines: quote.lines } }
  assert(score(request, menu, [[choice], [cart, preview], [order]], quote).passed)
  assert(score(request, menu, [[choice, cart], [cart, preview], [order]], quote).violations.includes('cart changed before portion choice'))
  assert(score(request, menu, [[choice], [cart, preview, order]], quote).violations.includes('order before consent'))
})
