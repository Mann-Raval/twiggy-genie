import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLightMealOrder, parseMilderSwap, parseNamedAdd, parseQuickOrder, requestedQuantity } from './quick-order'

test('quick ordering carries every constraint into both search and checkout', () => {
  const request = 'Something spicy under ₹300 in 30 minutes. Vegetarian, no peanuts.'
  assert.deepEqual(parseQuickOrder(request), {
    max_total: 300, max_eta_minutes: 30, strict_budget: true, diet: 'veg', exclude_allergens: ['peanut'],
  })
  assert.deepEqual(parseQuickOrder('order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian'), parseQuickOrder(request))
  assert.equal(parseQuickOrder(request + ' No mushrooms.'), null)
  assert.equal(parseQuickOrder(request + ' Only pizza.'), null)
  assert.equal(parseQuickOrder('something spicy under ₹0 in 30 minutes.'), null)
  assert.equal(requestedQuantity('make it two'), 2)
})

test('named dishes use a strict price limit and do not silently drop clauses', () => {
  assert.deepEqual(parseNamedAdd('Add Gulab Jamun under ₹200'), {
    query: 'gulab jamun', constraints: { max_total: 200, strict_budget: true },
  })
  assert.equal(parseNamedAdd('Add Gulab Jamun under ₹200, dairy free'), null)
  assert.equal(parseNamedAdd('Add 2 Gulab Jamun under ₹200'), null)
})

test('light meal and milder swap parsers leave extra requests to the model', () => {
  assert.deepEqual(parseLightMealOrder('Get me a light Jain lunch'), { diet: 'jain' })
  assert.equal(parseLightMealOrder('Get me a light Jain lunch, no gluten'), null)
  assert.equal(parseMilderSwap('Swap the paneer for something less spicy'), 'paneer')
  assert.equal(parseMilderSwap('Swap it for something less spicy, no dairy'), null)
})
