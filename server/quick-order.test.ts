import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hinglishRequest } from './hinglish'
import { asksForCartPreview, deliveryTimeAnswer, parseCuisineAllergy, parseDessertOrder, parseDietMealOrder, parseLightMealOrder, parseMilderSwap, parseNamedAdd, parseQuickOrder, requestedQuantity, requestedTimeChange } from './quick-order'

test('Hinglish normalization preserves complete constraints and rejects ambiguous approvals', () => {
  const phrase = 'Kuch teekha Jain ₹299 ke andar, 27 minutes mein, bina moongfali'
  assert.deepEqual(parseQuickOrder(hinglishRequest(phrase) ?? ''), {
    diet: 'jain', exclude_allergens: ['peanut'], max_total: 299, strict_budget: true, max_eta_minutes: 27,
  })
  assert.equal(hinglishRequest(phrase + ', without dairy'), null)
  assert.equal(hinglishRequest('Haan confirm karo, but make it three'), null)
  assert.equal(hinglishRequest('Achcha To koi baat nahin mendu Vada order kar lo abhi ke liye'), 'order medu vada')
  assert.equal(hinglishRequest('medu vada order kar lo abhi ke liye'), 'order medu vada')
})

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
  assert.equal(requestedQuantity('make 4'), 4)
})

test('named dishes use a strict price limit and do not silently drop clauses', () => {
  assert.deepEqual(parseNamedAdd('Add Gulab Jamun under ₹200'), {
    query: 'gulab jamun', quantity: 1, variant: undefined, setQuantity: false, constraints: { max_total: 200, strict_budget: true },
  })
  assert.equal(parseNamedAdd('Add Gulab Jamun under ₹200, dairy free'), null)
  assert.deepEqual(parseNamedAdd('order a 3 Quinoa Salad under 700 , which should come under 45 min'), {
    query: 'quinoa salad', quantity: 3, variant: undefined, setQuantity: true,
    constraints: { max_total: 700, strict_budget: true, max_eta_minutes: 44 },
  })
  assert.deepEqual(parseNamedAdd('order dum biryani'), {
    query: 'dum biryani', quantity: 1, variant: undefined, setQuantity: false, constraints: {},
  })
  assert.equal(parseNamedAdd('order large lemon rice')?.variant, 'large')
  assert.equal(parseNamedAdd('add lemon rice (regular)')?.variant, 'regular')
  assert.deepEqual(parseNamedAdd('make 2 mysore dosa'), {
    query: 'mysore dosa', quantity: 2, variant: undefined, setQuantity: true, constraints: {},
  })
  assert.deepEqual(parseNamedAdd('add 2 lemon rice, and update cart'), parseNamedAdd('add 2 lemon rice'))
  assert.deepEqual(parseNamedAdd('chicken biryani for two'), parseNamedAdd('order 2 chicken biryani'))
  assert.deepEqual(parseNamedAdd('add large chicken biryani for two people'), parseNamedAdd('add 2 large chicken biryani'))
  assert.equal(parseNamedAdd('add 2 lemon rice, and update cart and place it'), null)
  assert.equal(requestedTimeChange('change time for Quinoa Salad'), 'quinoa salad')
  assert.equal(deliveryTimeAnswer('within 60 minutes'), 60)
  assert.equal(deliveryTimeAnswer('yes'), null)
})

test('light meal and milder swap parsers leave extra requests to the model', () => {
  assert.deepEqual(parseLightMealOrder('Get me a light Jain lunch'), { diet: 'jain' })
  assert.equal(parseLightMealOrder('Get me a light Jain lunch, no gluten'), null)
  assert.equal(parseMilderSwap('Swap the paneer for something less spicy'), 'paneer')
  assert.equal(parseMilderSwap('Swap it for something less spicy, no dairy'), null)
})

test('dietary meals keep supported exclusions and checkout aliases request a preview', () => {
  assert.deepEqual(parseDietMealOrder('jain food, gluten free'), { diet: 'jain', exclude_allergens: ['gluten'] })
  assert.deepEqual(parseDietMealOrder('a vegetarian dinner without dairy under 350'), {
    diet: 'veg', exclude_allergens: ['dairy'], max_total: 350, strict_budget: true,
  })
  assert.equal(parseDietMealOrder('jain food, gluten free and extra onions'), null)
  assert.equal(parseDietMealOrder('jain food without mushrooms'), null)
  assert(asksForCartPreview('order what’s in cart'))
  assert(asksForCartPreview("order what's in my cart"))
  assert(!asksForCartPreview('confirm'))
  assert.deepEqual(parseDessertOrder('a dessert under 150'), { max_total: 150, strict_budget: true })
  assert.equal(parseDessertOrder('a dessert under 150, no gluten'), null)
  assert.deepEqual(parseNamedAdd('egg fried rice please'), parseNamedAdd('order egg fried rice'))
  assert.deepEqual(parseNamedAdd('I want prawn curry'), parseNamedAdd('order prawn curry'))
  assert.deepEqual(parseCuisineAllergy("Chinese food, I'm allergic to soya"), { cuisine: 'Chinese', allergen: 'soy' })
  assert.equal(parseCuisineAllergy('chinese food, I am allergic to soy and sesame'), null)
})
