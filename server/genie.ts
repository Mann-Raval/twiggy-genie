import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ChatApproval, ChatCart, ChatEvent, ChatInput, ChatMessage, MealSuggestion } from '../shared/chat'
import { catalogueNameTerms, cartSelectionSchema, matchesCatalogueName, type CartLine, type Quote } from '../shared/commerce'
import { cities } from '../shared/profile'
import { countedDishPair, dishFromAnotherRestaurant, hinglishRequest } from './hinglish'
import { mealTime } from './meal-time'
import { parseCartToolConstraints } from './mcp'
import type { Database } from './db'
import { CommerceError, type createCommerce } from './commerce'
import { conversations, users, type PendingApproval, type PendingTurn, type PendingVariant } from './schema'
import {
  asksForCartPreview, asksForMoreSpice, deliveryTimeAnswer, isPortionSize, menuDishName, menuVariant,
  parseCuisineAllergy, parseDessertOrder, parseDietMealOrder, parseLightMealOrder, parseMilderSwap, parseNamedAdd, parseQuickOrder,
  parseRestaurantRecommendation, requestedMixedVariants, requestedQuantity, requestedTimeChange, requestedVariant,
} from './quick-order'

type Args = Record<string, unknown>
type MenuDish = { id: string; name: string; rating: number; pricePaise: number; etaMinutes: number; spiceLevel: number; allergens: string[] }
type SearchVenue = { id: string; name: string; matchingDishes: MenuDish[] }
const cityNames = cities.join('|') + '|Bangalore'
const cityMention = new RegExp(`(?:^\\s*(?=${cityNames}[.!?]?\\s*$)|\\b(?:in|to|from|near) +)(${cityNames})(?=$|[ .,!?:])|\\b(${cityNames}) (?:mein|me)\\b`, 'gi')
const nearbyMenuRequest = /^(?:(?:which|what) dishes are (?:available|avaialable)|(?:show|list)(?: me)? (?:the )?menu|what(?:s| is) in (?:the )?menu(?: what can i order(?: now)?)?|what can i order(?: now)?)$/i
const timeSuggestionRequest = /^(?:what should i eat now|suggest (?:a meal|something to eat) (?:right )?now|suggest (?:another meal|something (?:new|else)))$/i
const timeOrderRequest = /^(?:order a meal (?:for (?:this time|now)|(?:right )?now)|order a (?:different|new) meal)$/i
const fullMenusRequest = /^(?:(?:show|list)(?: me)? )?(?:the )?(?:(?:full|whole) menus?|(?:(?:full|whole) )?menus? (?:for|from|at) (?:each|all(?: the)?) restaurants?)$/i
const allVersionsRequest = /^(?:please )?(?:order|add) all (regular|large|small|medium|special|combo) (?:items|dishes) from ([\p{L}\p{N} '&-]+)[.!?]?$/iu
const ingredientRequest = /^(?:ingredients (?:in|for|of) ([\p{L}\p{N} ()'-]+)|([\p{L}\p{N} ()'-]+?) ingred(?:ie|ia)nts?)[.!?]?$/iu
const suggestionReference = /^(?:please )?(?:(?:add|order|get)(?: me)? )?(?:the )?([\p{L}\p{N}][\p{L}\p{N} -]{0,60}) one[.!]?$/iu
const cartListingQuestion = /^(?:but )?(?:it|is|the cart|the preview) (?:says|shows) \S|^(?:is (?:that|this|it) |do i have ).+\?$|^(?:the )?[\p{L}\p{N}][\p{L}\p{N} ()'-]{1,79},? (?:isn['’]?t it|right)\??$/iu
const menuLine = (dish: MenuDish) => `- **${dish.name}** · ${rupees(dish.pricePaise)} · about ${dish.etaMinutes} min`
const cartItemNames = (quote: Quote) => quote.lines.map(line => `${line.quantity} × **${line.name}**`).join(', ')

function distinctDishes<T extends MenuDish>(dishes: T[], limit: number) {
  const choices = new Map<string, T>()
  for (const dish of dishes) {
    const baseName = menuDishName(dish.name)
    if (!choices.has(baseName)) choices.set(baseName, dish)
    if (choices.size === limit) break
  }
  return [...choices.values()]
}
const menuBlockers = {
  closed: 'the restaurant is closed',
  allergen: 'the menu lists an allergen you exclude',
  diet: 'it conflicts with your saved diet',
}
const lightMealNames = /\b(?:idli|upma|poha|khichdi|salad)\b/i
const mealNames = /\b(?:biryani|rice|dosa|idli|upma|poha|khichdi|salad|dal|thali|curry|noodles|pulao|chaat|vada|paneer|sambar|rajma|chole)\b/i
const dessertNames = /\b(?:gulab jamun|fruit custard|rasmalai|chikki|jalebi|kheer|halwa|kulfi|ice cream|ladoo|laddu|shrikhand|payasam|sandesh|rabri|brownie|cake)\b/i
export class GenieProviderError extends Error {
  constructor(readonly status?: number) { super('The model provider could not finish this reply.') }
}
class GenieModelTimeout extends Error {}
export type GenieTool = { name: string; description?: string; inputSchema: Args }
export type GeniePlanner = (context: {
  messages: ChatMessage[]
  city: string
  savedProfile: { diet: string; allergens: string[] }
  chatAllergens: string[]
  tools: GenieTool[]
  cart: ChatCart
  execute: (name: string, args: Args) => Promise<Args>
  text: (delta: string) => void
  usage: (usage: { inputTokens: number | null; outputTokens: number | null; model: string }) => void
  signal: AbortSignal
}) => Promise<void>

const modelTools = new Set(['search_restaurants', 'get_menu', 'view_cart', 'add_to_cart', 'track_order', 'preview_order'])
const affirm = /^(yes|yes please|yes,? place (the )?order|confirm|haan|hã)[.!]?$/iu
const approveReplacement = /^(?:(?:yes[, ]+)?(?:switch restaurants|replace (?:my|the) cart)|(?:ha(?:a)?n[, ]+)?(?:replace(?: aur switch)? kar do|(?:to )?restaurant badal do(?: aur mujhe jo chahie maine jo bola use order karo)?)|ha(?:a)?n[, ]+kisi aur restaurant se kar do order(?: to)?)[.!]?$/i
const approveSwitch = /^(?:yes(?: please)?|confirm|ha(?:a)?n)[.!]?$/i
const usualRequest = /^(?:(?:(?:please )?(order|reorder|get me)|what(?: is|'s|’s)) )?my (?:usual|ususal|usaul)[.!?]?$/i
const vagueMealRequest = /^(?:(?:please )?(?:find|get|show) me |i (?:want|would like) )?something (?:nice|good|tasty|delicious)[.!?]?$/i
const interruptedReply = 'Genie’s previous reply was interrupted. Check your cart before sending the request again.'
function withInterruptionNotice(messages: ChatMessage[]): ChatMessage[] {
  return messages.at(-1)?.role === 'user' ? [...messages, { role: 'assistant', text: interruptedReply }] : messages
}

function failureMessage(error: unknown, signal: AbortSignal) {
  if (signal.aborted) return 'Genie ran out of time or the connection closed. Check your cart before trying again.'
  if (error instanceof GenieModelTimeout) return 'The AI model took too long to reply. Check your cart before trying again. You can also say “Review my cart” or name the dish you’d like.'
  if (error instanceof GenieProviderError) {
    if (error.status === 429) return 'The AI provider is rate-limiting requests. Wait a minute, then check your cart and try again.'
    if (error.status === 401 || error.status === 403) return 'The AI provider rejected the server’s credentials or access. Check the provider settings.'
    if (error.status === 404) return 'The AI model is unavailable. Check the model name in the server settings.'
  }
  return 'Genie could not finish this reply. Check your cart before trying again.'
}
const rupees = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100)
function isApproval(pending: PendingTurn | null): pending is PendingApproval {
  return pending !== null && (pending.kind === 'checkout' || pending.kind === 'budget' || pending.kind === 'second' || pending.kind === 'replace')
}
const publicApproval = (pending: PendingTurn | null): ChatApproval | null => isApproval(pending) ? ({
  id: pending.id, kind: pending.kind, totalPaise: pending.totalPaise, expiresAt: pending.expiresAt, quote: pending.quote,
}) : null
const variantQuestion = (choice: PendingVariant) => `Which size or menu version would you like for ${choice.quantity} ${choice.quantity === 1 ? 'serving' : 'servings'}?\n\n${choice.options.map(option =>
  `- **${option.name}**${option.variant === 'no size listed' ? ' (No size listed)' : ''} · ${rupees(option.pricePaise)} each${option.etaMinutes === undefined ? '' : ` · about ${option.etaMinutes} min`}`).join('\n')}`
const cartEditError = (data: Args, fallback: string) => typeof data.proposedTotalPaise === 'number' && typeof data.profileBudgetPaise === 'number'
  ? `That would make the cart ${rupees(data.proposedTotalPaise)}, above your saved budget of ${rupees(data.profileBudgetPaise)}. Your cart is unchanged.`
  : String(data.error ?? fallback)
const toolPayloadQuote = (value: Args): Quote => ({
  restaurantId: value.restaurantId as Quote['restaurantId'], lines: value.lines as Quote['lines'],
  totalPaise: Number(value.totalPaise), etaMinutes: Number(value.etaMinutes),
})

export function createGenie(db: Database, commerce: ReturnType<typeof createCommerce>, planner?: GeniePlanner, clock: () => Date = () => new Date()) {
  const active = new Set<string>()
  async function state(userId: string, city: string) {
    const [row] = await db.select().from(conversations).where(eq(conversations.userId, userId))
    const deliveryCity = row?.messages.at(-1)?.deliveryCity
    if (deliveryCity && deliveryCity !== city) return { messages: [], pending: null }
    return { messages: row?.messages ?? [], pending: row?.pending && new Date(row.pending.expiresAt) > clock() ? row.pending : null }
  }

  async function save(userId: string, messages: ChatMessage[], pending: PendingTurn | null) {
    const next = { messages: messages.slice(-32), pending }
    await db.insert(conversations).values({ userId, ...next }).onConflictDoUpdate({ target: conversations.userId, set: next })
  }

  async function whileIdle<T>(userId: string, busyMessage: string, work: () => Promise<T>): Promise<T> {
    if (active.has(userId)) throw new CommerceError(409, 'TURN_RUNNING', busyMessage)
    active.add(userId)
    try { return await work() }
    finally { active.delete(userId) }
  }

  return {
    updateProfile: <T>(userId: string, update: () => Promise<T>) =>
      whileIdle(userId, 'Wait for Genie to finish before saving your delivery profile.', update),
    updateCart: <T>(userId: string, update: () => Promise<T>) =>
      whileIdle(userId, 'Wait for Genie to finish before editing your cart.', update),
    reset: (userId: string) => whileIdle(userId, 'Wait for the current reply before starting a new chat.', () => save(userId, [], null)),
    async snapshot(userId: string, city: string) {
      const [current, history] = await Promise.all([state(userId, city), commerce.orderHistory(userId, 0)])
      const order = history.orders.find(order => !['DELIVERED', 'CANCELLED'].includes(order.status))
      return {
        messages: active.has(userId) ? current.messages : withInterruptionNotice(current.messages),
        approval: publicApproval(current.pending), configured: Boolean(planner),
        portionOptions: current.pending?.kind === 'variant' ? current.pending.options.map(option => option.variant) : [],
        order: order && { orderId: order.orderId, status: order.status, totalPaise: order.totalPaise,
          placedAt: order.placedAt, cancellableUntil: order.cancellableUntil },
      }
    },
    async turn(userId: string, token: string, url: URL, input: ChatInput, emit: (event: ChatEvent) => void, signal: AbortSignal) {
      if (active.has(userId)) throw new CommerceError(409, 'TURN_RUNNING', 'Wait for the current reply.')
      active.add(userId)
      const client = new Client({ name: 'twiggy-web-genie', version: '0.4.0' })
      let acceptedMessages: ChatMessage[] | undefined
      try {
        const [profile] = await db.select({ city: users.city, diet: users.diet, allergens: users.allergens, budgetPaise: users.budgetPaise }).from(users).where(eq(users.id, userId))
        if (!profile) throw new CommerceError(401, 'UNAUTHENTICATED', 'The delivery profile is unavailable.')
        const { city } = profile
        let { messages, pending } = await state(userId, city)
        const hinglish = input.type === 'message' ? hinglishRequest(input.text) : null
        const intent = input.type === 'message' ? hinglish ?? input.text : ''
        const otherCity = input.type === 'message' ? Array.from(input.text.matchAll(cityMention), match =>
          cities.find(name => name.toLowerCase() === (match[1] ?? match[2]).toLowerCase()) ?? 'Bengaluru')
          .find(name => name !== city) : undefined
        const previous = isApproval(pending) ? pending : null
        const choice = pending?.kind === 'variant' ? pending : null
        const review = pending?.kind === 'cart_review'
        const priceFollowup = /^(?:₹\s*)?(\d+(?:\.\d{1,2})?) [wv]ali(?: bhi)? ([a-z][a-z -]+?) available hai use dhundho aur ([a-z][a-z -]+?) ke sa(?:th|ath) add karo[.!]?$/i.exec(intent)
        const firstQuotedDish = priceFollowup && parseNamedAdd(`add ${priceFollowup[2]}`)
        const secondQuotedDish = priceFollowup && parseNamedAdd(`add ${priceFollowup[3]}`)
        const matchesSwitch = previous?.kind === 'replace' && firstQuotedDish && secondQuotedDish && priceFollowup &&
          previous.quote?.lines.length === 2 && previous.quote.lines.some(line => menuDishName(line.name) === firstQuotedDish.query &&
            line.unitPricePaise === Math.round(Number(priceFollowup[1]) * 100)) &&
          previous.quote.lines.some(line => menuDishName(line.name) === secondQuotedDish.query)
        const approved = previous && (input.type === 'approve' ? input.approvalId === previous.id
          : previous.kind === 'replace' ? approveSwitch.test(intent) || approveReplacement.test(intent) : affirm.test(intent))
        if (input.type === 'approve' && !approved) throw new CommerceError(409, 'STALE_APPROVAL', 'That approval is no longer available. Review a fresh cart.')
        const userText = input.type === 'message' ? input.text : input.type === 'quantity' ? `Change cart quantity to ${input.quantity}.`
          : input.type === 'selection' ? 'Add my selection from Explore.' : 'Yes, confirm.'
        messages = [...withInterruptionNotice(messages), { role: 'user', text: userText, deliveryCity: city }]
        const chatAllergens = [...new Set(messages.flatMap(message => {
          const allergy = message.role === 'user' ? parseCuisineAllergy(message.text) : null
          return allergy ? [allergy.allergen] : []
        }))]
        function withChatAllergens(filters: Args) {
          if (!chatAllergens.length) return filters
          const exclusions = Array.isArray(filters.exclude_allergens) ? filters.exclude_allergens : []
          return { ...filters, exclude_allergens: [...new Set([...exclusions, ...chatAllergens])] }
        }
        pending = null
        await save(userId, messages, null)
        acceptedMessages = messages
        emit({ type: 'approval', approval: null })
        await client.connect(new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { Authorization: 'Bearer ' + token } },
        }))
        let reply = ''
        let modelUsed = false
        let menuRestaurantIds: string[] | undefined
        let mealSuggestions: MealSuggestion[] | undefined
        const text = (delta: string) => { reply += delta; emit({ type: 'delta', text: delta }) }
        let toolCount = 0
        const runTool = async (name: string, args: Args = {}) => {
          signal.throwIfAborted()
          if (++toolCount > 16) throw new Error('Tool limit reached')
          const start = performance.now()
          emit({ type: 'trace', tool: name, outcome: 'running' })
          try {
            const result = await client.callTool({ name, arguments: args }, undefined, { signal, timeout: 12000 })
            const block = Array.isArray(result.content) ? result.content.find(item => item.type === 'text') : undefined
            const data = (result.structuredContent ?? (block ? JSON.parse(String(block.text)) : {})) as Args
            emit({ type: 'trace', tool: name, outcome: result.isError ? 'blocked' : 'done', elapsedMs: Math.round(performance.now() - start) })
            return { data, failed: Boolean(result.isError) }
          } catch (error) {
            emit({ type: 'trace', tool: name, outcome: 'blocked', elapsedMs: Math.round(performance.now() - start) })
            throw error
          }
        }
        const readCart = async () => {
          const result = await runTool('view_cart')
          if (result.failed) throw new Error('Unable to read cart')
          const cart = result.data as unknown as ChatCart
          emit({ type: 'cart', cart })
          return cart
        }
        async function showPreview(cart: ChatCart) {
          let version = cart.version
          if (cart.quote?.restaurantId && chatAllergens.some(allergen => !cart.constraints.excludeAllergens?.includes(allergen))) {
            const line = cart.lines[0]
            const edit = await runTool('add_to_cart', {
              dish_id: line.dishId, operation: 'set', quantity: line.quantity, expected_version: version,
              constraints: { exclude_allergens: chatAllergens },
            })
            if (edit.failed) {
              text(edit.data.code === 'UNSAFE_DISH'
                ? 'A cart item doesn’t match the allergen exclusions from this chat. Remove or replace it before checkout.'
                : String(edit.data.error ?? 'I couldn’t verify your cart against the allergen exclusions from this chat.'))
              return null
            }
            version = Number(edit.data.version)
          }
          const { data, failed } = await runTool('preview_order', { expected_version: version })
          if (failed) { text(String(data.error ?? 'Please review the cart.')); return null }
          const quote = toolPayloadQuote(data)
          const approval: PendingApproval = {
            id: randomUUID(), kind: 'checkout', confirmation: String(data.confirmation_id),
            expiresAt: String(data.expires_at), totalPaise: quote.totalPaise, quote,
          }
          text(hinglish
            ? `Total ${rupees(quote.totalPaise)} hai. Cart check karke “haan” boliye ya confirm button dabaiye.`
            : `Review your order for ${rupees(quote.totalPaise)}. Say yes or use the button to confirm.`)
          return approval
        }

        if (otherCity) {
          text(`Your delivery city is **${city}**. To browse or order in **${otherCity}**, update the city and delivery address in **Profile** first.`)
        } else if (approved && previous) {
          if (previous.kind === 'budget' || previous.kind === 'replace') {
            const { data, failed } = await runTool('add_to_cart', { ...previous.edit,
              ...(previous.challenge && { budget_challenge: previous.challenge }) })
            if (failed) text(cartEditError(data, 'The edit could not be applied.'))
            else {
              if (previous.kind === 'replace') text('I switched the cart to the new restaurant.\n\n')
              pending = await showPreview(await readCart())
            }
          } else {
            const { data, failed } = await runTool('place_order', {
              confirmation_id: previous.confirmation,
              ...(previous.kind === 'second' ? { second_confirmation_challenge: previous.challenge } : {}),
            })
            if (failed) text(String(data.error ?? 'The order could not be placed.'))
            else if (data.second_confirmation) {
              const second = data.second_confirmation as { challenge: string; totalPaise: number }
              pending = { ...previous, id: randomUUID(), kind: 'second', challenge: second.challenge, totalPaise: second.totalPaise }
              text(hinglish
                ? `Total ${rupees(second.totalPaise)} hai. Order place karne ke liye ek baar aur “haan” boliye.`
                : `The total is ${rupees(second.totalPaise)}. Confirm once more to place this order.`)
            } else {
              const order = data.order as Quote & { orderId: string; status: string; history: { at: string }[]; cancellableUntil: string }
              emit({ type: 'order', order: {
                orderId: order.orderId, status: order.status, totalPaise: order.totalPaise,
                lines: order.lines, placedAt: order.history[0]?.at, cancellableUntil: order.cancellableUntil,
              } })
              text(hinglish
                ? `${rupees(order.totalPaise)} ka order place ho gaya. Yeh simulated delivery hai.`
                : `Order placed for ${rupees(order.totalPaise)}. This is a simulated delivery.`)
            }
          }
        } else if (matchesSwitch) {
          const cart = await readCart()
          if (cart.version !== previous?.edit?.expected_version) text('The cart changed. Ask for a fresh switch offer.')
          else {
            pending = previous
            text('That price and both dishes match the switch offer below. Approve the switch to update your cart and review checkout.')
          }
        } else if (input.type === 'message' && (affirm.test(intent) || approveReplacement.test(intent))) {
          if (previous?.kind === 'replace') {
            pending = previous
            text('Please approve the cart switch first. I’ll show the new checkout preview after the switch.')
          } else if (choice) { pending = choice; text(variantQuestion(choice)) }
          else if (review) {
            const cart = await readCart()
            if (!cart.lines.length) text('Your cart is empty.')
            else pending = await showPreview(cart)
          } else if (approveReplacement.test(intent)) {
            text('There’s no active restaurant-switch offer. Tell me which dishes and quantities should go in the new cart.')
          } else {
            const cart = await readCart()
            text(cart.lines.length
              ? 'There’s no active confirmation. Say “Review my cart” to see a fresh checkout preview before confirming.'
              : 'There is no order or budget change waiting for confirmation. Tell me what you’d like to order or change.')
          }
        } else if (input.type === 'message' && /^(no|no thanks|never mind|not now)[.!]?$/i.test(intent) && (previous || choice || review)) {
          text('Okay. Your cart is unchanged.')
        } else if (input.type === 'message' && vagueMealRequest.test(intent.replace(/\s+/g, ' '))) {
          text('Would you prefer a light snack, a full meal, or dessert?')
        } else {
          const cart = await readCart()
          const message = intent
          const cuisineAllergy = parseCuisineAllergy(message)
          const restaurantRequest = parseRestaurantRecommendation(message)
          const quick = parseQuickOrder(message)
          const timeChange = requestedTimeChange(message)
          const etaAnswer = deliveryTimeAnswer(message)
          const earlierRequests = messages.slice(0, -1).filter(entry => entry.role === 'user').slice(-8)
          const timeTarget = timeChange ?? (etaAnswer !== null
            ? requestedTimeChange(earlierRequests.at(-1)?.text ?? '') : undefined)
          const earlierOrder = timeTarget && earlierRequests.map(entry => parseNamedAdd(entry.text))
            .reverse().find(order => order?.query === timeTarget)
          const revised = earlierOrder && etaAnswer !== null
            ? { ...earlierOrder, constraints: { ...earlierOrder.constraints, max_eta_minutes: etaAnswer } } : null
          const searchElsewhere = dishFromAnotherRestaurant(message)
          const namedRequest = revised ?? parseNamedAdd(searchElsewhere ? `order ${searchElsewhere}` : message)
          const lightMeal = parseLightMealOrder(message)
          const dietMeal = parseDietMealOrder(message)
          const dessert = parseDessertOrder(message)
          const meal = lightMeal ?? dietMeal ?? dessert
          const milderSwap = parseMilderSwap(message)
          const moreSpice = asksForMoreSpice(message)
          const sizeAnswer = requestedVariant(message)
          const quotedPrice = /^(?:₹\s*|rs\.?\s*)?(\d+(?:\.\d{1,2})?) (?:[wv]al[ai]|one|please)(?: kar do)?[.!]?$/i.exec(message.trim())
          const priceChoices = choice && quotedPrice
            ? choice.options.filter(option => option.pricePaise === Math.round(Number(quotedPrice[1]) * 100)) : []
          const spokenSize = /^(.*?) (?:la[l]? )?(small|medium|large|regular|special|combo) kar do[.!]?$/i.exec(message.trim())
          const portionReply = /^(small|medium|large|regular|special|combo) [wv]ali kar do(?: aur (ek|do|teen|chaar|paanch|\d{1,2}) karna)?[.!]?$/i.exec(message.trim())
          const portionCount = portionReply?.[2]?.toLowerCase()
          const chosenCount = portionCount ? ({ ek: 1, do: 2, teen: 3, chaar: 4, paanch: 5 }[portionCount] ?? Number(portionCount)) : choice?.quantity
          const dishSize = choice && spokenSize && choice.options.some(option => menuDishName(option.name) === spokenSize[1].toLowerCase())
            ? spokenSize[2].toLowerCase() : undefined
          const mixedSizes = requestedMixedVariants(message)
          const doubleCart = /^double (?:my|the) cart[.!]?$/i.test(message)
          const quantity = doubleCart ? (cart.lines[0]?.quantity ?? 1) * 2 : requestedQuantity(message)
          const usualIntent = usualRequest.exec(message.replace(/\s+/g, ' '))
          const explicitRemoval = /^(?:please )?(?:remove|delete) [\p{L}\p{N} ()'-]+(?:[.!])?$/iu.test(message) && !/\b(?:and|then)\b/i.test(message)
          let changed = false
          let reviewRequested = false
          const budget = { approval: null as PendingApproval | null }
          let latestVersion = cart.version
          let modelSignal: AbortSignal | undefined
          let blockedSwitch: Args | undefined
          let unauthorizedRemoval = false
          let dispatch: Promise<unknown> = Promise.resolve()
          async function offerSwitch(lines: CartLine[], filters: Args = {}) {
            const constraints = withChatAllergens(filters)
            try {
              const { proposed, restaurant } = await commerce.quoteCartReplacement(userId, cart.version, lines, parseCartToolConstraints(constraints))
              if (!cart.lines.length || proposed.restaurantId === cart.quote?.restaurantId) {
                text('Please tell me which item or quantity you’d like to change in your current cart.')
                return
              }
              const items = proposed.lines.map(line => ({ dish_id: line.dishId, quantity: line.quantity }))
              pending = { id: randomUUID(), kind: 'replace', totalPaise: proposed.totalPaise,
                expiresAt: new Date(clock().getTime() + 300000).toISOString(), quote: proposed,
                edit: { ...(items.length === 1 ? items[0] : { items }), operation: 'replace_cart', expected_version: cart.version,
                  expected_total_paise: proposed.totalPaise, request_id: randomUUID(), constraints },
              }
              text(`Switch to **${restaurant}** for **${rupees(proposed.totalPaise)} total**, about **${proposed.etaMinutes} min**? This would replace your current cart with:\n\n${proposed.lines.map(line => `- **${line.quantity} × ${line.name}** · ${rupees(line.unitPricePaise * line.quantity)}`).join('\n')}`)
            } catch (error) {
              if (!(error instanceof CommerceError)) throw error
              text(`${error.message} Your cart is unchanged.`)
            }
          }
          const execute = (name: string, args: Args): Promise<Args> => {
            const next = dispatch.then(async () => {
              modelSignal?.throwIfAborted()
              if (!modelTools.has(name)) return { code: 'TOOL_NOT_AVAILABLE' }
              if (name === 'preview_order') {
                if (blockedSwitch || unauthorizedRemoval) return { code: 'CART_EDIT_BLOCKED' }
                reviewRequested = true
                return { status: 'The app will present the current valid cart for review.' }
              }
              if (name === 'add_to_cart' && budget.approval) return { code: 'APPROVAL_PENDING' }
              if (name === 'add_to_cart' && args.operation === 'replace_cart') {
                if (modelSignal && cart.lines.length && !changed) blockedSwitch ??= args
                return { code: 'ASK_BEFORE_SWITCHING' }
              }
              if (name === 'add_to_cart' && blockedSwitch) return { code: 'ASK_BEFORE_SWITCHING' }
              if (name === 'add_to_cart' && modelSignal && args.operation === 'remove' && !explicitRemoval) {
                unauthorizedRemoval = true
                return { code: 'EXPLICIT_REMOVAL_REQUIRED' }
              }
              const edit = name === 'search_restaurants' || name === 'get_menu' ? withChatAllergens(args) : { ...args }
              if (name === 'add_to_cart') {
                if (chatAllergens.length) edit.constraints = withChatAllergens((edit.constraints as Args | undefined) ?? {})
                delete edit.budget_challenge
                edit.request_id = randomUUID()
                edit.expected_version = latestVersion
              }
              const { data, failed } = await runTool(name, edit)
              if (name === 'add_to_cart') {
                if (!failed) {
                  changed = true
                  latestVersion = Number(data.version)
                  await readCart()
                } else if (data.budgetChallenge) {
                  budget.approval = { id: randomUUID(), kind: 'budget', challenge: String(data.budgetChallenge),
                    edit, totalPaise: Number(data.proposedTotalPaise), expiresAt: String(data.expiresAt) }
                } else if (modelSignal && data.code === 'RESTAURANT_MISMATCH') {
                  blockedSwitch = edit
                  reviewRequested = false
                }
              }
              const { budgetChallenge: _budgetChallenge, confirmation_id: _confirmation, second_confirmation: _second, ...safe } = data
              if (modelSignal && name === 'search_restaurants' && Array.isArray(safe.restaurants)) {
                // The browser can still follow the tool trace. Give the model a short list to choose from.
                safe.restaurants = safe.restaurants.slice(0, 6).map((venue: { matchingDishes?: unknown[] }) => ({
                  ...venue, matchingDishes: venue.matchingDishes?.slice(0, 4) ?? [],
                }))
              }
              return safe
            })
            dispatch = next.catch(() => {})
            return next
          }
          const dishName = timeChange ?? namedRequest?.query
          const cartAllergens = cart.constraints.excludeAllergens ?? []
          const location = !restaurantRequest && !quick && !meal && !usualIntent && dishName
            ? await commerce.namedDishLocation(userId, dishName, [...chatAllergens, ...cartAllergens]) : undefined
          const named = location ? namedRequest : null
          const constraints = quick ?? named?.constraints
          const browseText = message.replace(/['’]/g, '').replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim()
          const menuQuestion = nearbyMenuRequest.test(browseText)
          const timedOrder = timeOrderRequest.test(browseText)
          const timedSuggestion = timedOrder || timeSuggestionRequest.test(browseText)
          const allMenus = fullMenusRequest.test(browseText)
          const previousReply = messages.at(-2)
          const offered = previousReply?.mealSuggestions ?? []
          const reference = offered.length ? suggestionReference.exec(message) : null
          const referenceTerms = reference ? catalogueNameTerms(reference[1].replace(/\b(?:panner|paner)\b/gi, 'paneer')) : []
          const referenced = referenceTerms.length ? offered.filter(option => {
            const terms = catalogueNameTerms(option.name)
            return referenceTerms.every(term => terms.includes(term))
          }) : []
          const ingredients = ingredientRequest.exec(message.trim())
          const ingredientDish = ingredients && parseNamedAdd(`add ${ingredients[1] ?? ingredients[2]}`)
          const both = /^order both$/i.test(browseText) && offered.length >= 2
          const pair = searchElsewhere ? null : countedDishPair(message)
          const allVersions = allVersionsRequest.exec(message)
          const namedSelection = !searchElsewhere && namedRequest && !namedRequest.setQuantity && namedRequest.quantity === 1 && !Object.keys(namedRequest.constraints).length
            ? offered.find(option => menuDishName(option.name) === namedRequest.query &&
              (!namedRequest.variant || menuVariant(option.name) === namedRequest.variant)) : undefined
          const selected = reference ? (referenced.length === 1 ? referenced[0] : undefined) : namedSelection
          const namedCartLines = !searchElsewhere && named?.setQuantity ? cart.quote?.lines.filter(line => matchesCatalogueName(menuDishName(line.name), named.query) &&
            (!named.variant || menuVariant(line.name) === named.variant)) ?? [] : []
          if (input.type === 'selection') {
            const menu = await execute('get_menu', { restaurant_id: input.restaurantId })
            const venue = menu.restaurant as { name: string } | undefined
            const dish = (menu.dishes as (MenuDish & { eligible: boolean })[] | undefined)?.find(item => item.id === input.dishId)
            if (!venue || !dish?.eligible) text('This listing is unavailable with your current delivery profile.')
            else if (cart.lines.length && cart.quote?.restaurantId !== input.restaurantId) {
              await offerSwitch([{ dishId: dish.id, quantity: 1 }])
            } else {
              const edit = await execute('add_to_cart', { dish_id: dish.id })
              if (changed) text(`I added **${dish.name}** from **${venue.name}** to your cart.`)
              else if (!budget.approval) text(cartEditError(edit, 'That dish could not be added.'))
            }
          } else if (input.type === 'quantity') {
            const item = cart.quote?.lines.find(line => line.dishId === input.dishId)
            if (input.expectedVersion !== cart.version || !item) text('The cart changed. Review the current items before editing the quantity.')
            else {
              const updated = await execute('add_to_cart', { dish_id: item.dishId, operation: 'set', quantity: input.quantity })
              if (changed) text(`Updated **${item.name}** to ${input.quantity}.`)
              else if (!budget.approval) text(cartEditError(updated, 'That quantity could not be updated.'))
            }
          } else if (cart.lines.length && cartListingQuestion.test(message)) {
            mealSuggestions = offered.length ? offered : undefined
            text(cart.quote?.lines.length
              ? `Your cart currently contains ${cartItemNames(cart.quote)} for ${rupees(cart.quote.totalPaise)}. I left it as it was. Say “Review my cart” for a fresh preview, or tell me what to change.`
              : `${cart.blocker?.message ?? 'I couldn’t verify the current cart.'} I left it as it was.`)
          } else if (ingredientDish) {
            const listing = offered.find(option => menuDishName(option.name) === ingredientDish.query &&
              (!ingredientDish.variant || menuVariant(option.name) === ingredientDish.variant))
            if (listing) {
              const menu = await execute('get_menu', { restaurant_id: listing.restaurantId })
              const dish = (menu.dishes as MenuDish[] | undefined)?.find(dish => dish.id === listing.id)
              if (dish) {
                mealSuggestions = [listing]
                const tags = dish.allergens.map(tag => tag.replaceAll('_', ' ')).join(', ')
                text(`The catalogue doesn’t provide a full ingredient list for **${listing.name}** from **${listing.restaurant}**. ${tags ? `It lists these allergens: ${tags}.` : 'This listing has no allergen tags.'} Cross-contact is unknown.`)
              } else text('I couldn’t verify that menu listing. The catalogue only provides listed allergens, and cross-contact is unknown.')
            } else text('The catalogue provides listed allergens and doesn’t include full ingredient lists. Tell me the dish and restaurant if you want to check its menu listing. Cross-contact is unknown.')
          } else if (mixedSizes && !choice) {
            text('Which dish are those sizes for? Tell me the dish name so I can check prices and delivery estimates.')
          } else if (allVersions) {
            const version = allVersions[1].toLowerCase()
            const restaurant = allVersions[2].trim().toLowerCase().replace(/^biryani up (?=\d)/, 'biryani hub ')
            const { diet, maxEta } = cart.constraints
            const result = await execute('search_restaurants', { query: restaurant, diet, max_eta_minutes: maxEta, exclude_allergens: cartAllergens, limit: 30 })
            const venues = result.restaurants as SearchVenue[] | undefined
            const venue = venues?.find(candidate => candidate.name.toLowerCase() === restaurant)
            const listings = venue?.matchingDishes.filter(dish => menuVariant(dish.name) === version) ?? []
            if (!venues) text(String(result.error ?? 'I couldn’t check that restaurant right now.'))
            else if (!venue || !listings.length) text(`I couldn’t find eligible ${version} listings there. Your cart is as it was.`)
            else {
              mealSuggestions = listings.map(dish => ({ id: dish.id, name: dish.name, restaurantId: venue.id, restaurant: venue.name }))
              if (cart.lines.length && cart.quote?.restaurantId !== venue.id) {
                text(`Your cart is from another restaurant. Here are eligible listings at **${venue.name}**:\n\n${listings.map(menuLine).join('\n')}`)
              } else if (listings.length > 12) {
                text(`Which of these ${version} listings at **${venue.name}** would you like?\n\n${listings.map(menuLine).join('\n')}`)
              } else {
                const items = listings.map(dish => ({ dish_id: dish.id, quantity: 1 }))
                const edit = await execute('add_to_cart', items.length > 1 ? { items } : items[0])
                if (changed) text(`I added ${items.length} ${version} ${items.length === 1 ? 'listing' : 'listings'} from **${venue.name}**.`)
                else if (!budget.approval) {
                  text(`${cartEditError(edit, 'I couldn’t add these listings.')}\n\nWhich would you like from **${venue.name}**?\n\n${listings.map(menuLine).join('\n')}`)
                }
              }
            }
          } else if (!mixedSizes && pair) {
            const requests = pair.map(parseNamedAdd)
            if (requests.every(request => request && !Object.keys(request.constraints).length)) {
              const { diet, maxEta } = cart.constraints
              const groups = []
              for (const request of requests) {
                const { query, variant, quantity } = request!
                const result = await execute('search_restaurants', { query, diet, max_eta_minutes: maxEta, exclude_allergens: cartAllergens, limit: 30 })
                const venues = result.restaurants as SearchVenue[] | undefined
                if (!venues) break
                const matches = new Map<string, { dish: MenuDish; quantity: number; restaurant: string }>()
                for (const venue of venues) {
                  const dish = venue.matchingDishes.filter(dish => menuDishName(dish.name) === query && (!variant || menuVariant(dish.name) === variant))
                    .sort((a, b) => a.pricePaise - b.pricePaise || a.etaMinutes - b.etaMinutes || a.id.localeCompare(b.id))[0]
                  if (dish) matches.set(venue.id, { dish, quantity, restaurant: venue.name })
                }
                groups.push(matches)
              }
              const [first, second] = groups
              const offeredVenue = offered.length && offered.every(option => option.restaurantId === offered[0].restaurantId) &&
                requests.every(request => offered.some(option => menuDishName(option.name) === request?.query &&
                  (!request.variant || menuVariant(option.name) === request.variant)))
                ? offered[0].restaurantId : undefined
              const plans = second ? [...first].flatMap(([id, dish]) => {
                const other = second.get(id)
                if (!other || (offeredVenue && offeredVenue !== id) || (cart.lines.length && cart.quote?.restaurantId !== id)) return []
                return [{ dishes: [dish, other], total: dish.dish.pricePaise * dish.quantity + other.dish.pricePaise * other.quantity }]
              }).sort((a, b) => a.total - b.total) : []
              const plan = plans[0]
              const switchPlan = second && !plan && cart.quote?.restaurantId ? [...first].flatMap(([id, dish]) => {
                const other = second.get(id)
                if (!other || id === cart.quote?.restaurantId || (offeredVenue && offeredVenue !== id)) return []
                return [{ lines: [dish, other].map(item => ({ dishId: item.dish.id, quantity: item.quantity })),
                  total: dish.dish.pricePaise * dish.quantity + other.dish.pricePaise * other.quantity }]
              }).sort((a, b) => a.total - b.total)[0] : undefined
              if (!second) text('I couldn’t finish checking both dishes. Your cart is as it was.')
              else if (switchPlan) await offerSwitch(switchPlan.lines)
              else if (!plan) {
                mealSuggestions = offered.length ? offered : undefined
                text('I couldn’t match both dishes at one eligible restaurant for this cart. Which dish would you like me to add first?')
              } else {
                const edit = await execute('add_to_cart', { items: plan.dishes.map(({ dish, quantity }) => ({ dish_id: dish.id, quantity })) })
                if (changed) text(`I added ${plan.dishes.map(({ dish, quantity }) => `${quantity} × **${dish.name}**`).join(' and ')} from **${plan.dishes[0].restaurant}** for ${rupees(plan.total)}.`)
                else if (!budget.approval) text(cartEditError(edit, 'I couldn’t add both dishes. Your cart is as it was.'))
              }
            } else text('Which dish would you like me to add first? I left your cart as it was.')
          } else if (both && offered.length > 2) {
            mealSuggestions = offered
            text('Which two dishes from the list did you mean?')
          } else if (both && offered[0].restaurantId !== offered[1].restaurantId) {
            mealSuggestions = offered
            text('These dishes are from different restaurants, so they need separate checkouts. Which one would you like to add first?')
          } else if (reference && !selected) {
            mealSuggestions = offered
            const choices = referenced.length ? referenced : offered
            text(`Which of these did you mean?\n\n${choices.map(option => `- **${option.name}** from ${option.restaurant}`).join('\n')}`)
          } else if (selected && cart.quote?.restaurantId && cart.quote.restaurantId !== selected.restaurantId) {
            await offerSwitch([{ dishId: selected.id, quantity: 1 }])
          } else if (selected) {
            const edit = await execute('add_to_cart', { dish_id: selected.id })
            const added = (edit.quote as Quote | undefined)?.lines.find(line => line.dishId === selected.id)
            if (added) text(`I added **${added.name}** from ${selected.restaurant} to your cart.`)
            else if (!budget.approval) text(cartEditError(edit, 'That suggestion is no longer available. Ask for fresh options.'))
          } else if (timedSuggestion) {
            if (timedOrder && cart.lines.length) {
              text('Your cart already has items. Say “review my cart” to see the current selection before choosing another meal.')
            } else {
              const period = mealTime(clock())
              const search = await execute('search_restaurants', { limit: 30 })
              const venues = search.restaurants as SearchVenue[] | undefined
              const history = await commerce.orderHistory(userId, 0)
              const latest = history.orders.find(order => order.status !== 'CANCELLED')
              const recent = new Set([...(cart.quote?.lines ?? []), ...(latest?.lines ?? [])].map(line => menuDishName(line.name)))
              const options = venues?.flatMap(venue => venue.matchingDishes.map(dish => ({ ...dish, restaurant: venue.name, restaurantId: venue.id }))) ?? []
              const fresh = options.filter(dish => !recent.has(menuDishName(dish.name)))
              const freshForPeriod = fresh.filter(dish => period.dishes.test(dish.name))
              const forPeriod = options.filter(dish => period.dishes.test(dish.name))
              const candidates = freshForPeriod.length ? freshForPeriod : fresh.length ? fresh : forPeriod.length ? forPeriod : options
              const suggestions = distinctDishes(candidates, 3)
              const first = suggestions[0]
              if (!venues) text(String(search.error ?? 'I couldn’t check the catalogue right now.'))
              else if (!first) text(`I couldn’t find an open restaurant in ${city} with a dish that fits your profile and budget.`)
              else if (timedOrder) {
                const edit = await execute('add_to_cart', { dish_id: first.id })
                if (changed) text(`I added **${first.name}** from ${first.restaurant} for ${rupees(first.pricePaise)}.`)
                else if (!budget.approval) text(cartEditError(edit, 'That meal could not be added.'))
              } else {
                const choices = distinctDishes([...suggestions, ...fresh], 3)
                mealSuggestions = choices.map(({ id, name, restaurantId, restaurant }) => ({ id, name, restaurantId, restaurant }))
                const intro = candidates === freshForPeriod || candidates === forPeriod
                  ? `Here are ${period.label} options in **${city}**, based on India time:`
                  : `I didn’t find a ${period.label} match${forPeriod.length ? ' different from your recent meal' : ''}. Here are eligible alternatives in **${city}**:`
                const showOptions = (items: typeof choices) => items.map(dish => `${menuLine(dish)} · ${dish.restaurant}`).join('\n')
                const alternatives = choices.slice(suggestions.length)
                const extra = alternatives.length ? `\n\nOther options that fit your profile and budget:\n\n${showOptions(alternatives)}` : ''
                text(`${intro}\n\n${showOptions(suggestions)}${extra}\n\nTell me which dish you’d like, or say “Order a meal for now” and I’ll pick one for you to review.`)
              }
            }
          } else if (cuisineAllergy) {
            const search = await execute('search_restaurants', { cuisine: cuisineAllergy.cuisine, limit: 10 })
            const venues = search.restaurants as SearchVenue[] | undefined
            const allergen = cuisineAllergy.allergen.replaceAll('_', ' ')
            if (!venues) text(String(search.error ?? 'I couldn’t check the catalogue for your allergen exclusion.'))
            else {
              const suggestions = venues.slice(0, 3).map(venue => ({ dish: venue.matchingDishes[0], venue: venue.name })).filter(option => option.dish)
              text(suggestions.length
                ? `I found these options with no **${allergen}** listed that match your saved preferences. Cross-contact is unknown.\n\n${suggestions.map(({ dish, venue }) => `- **${dish.name}** at ${venue} · ${rupees(dish.pricePaise)}`).join('\n')}\n\nTell me which dish you’d like. Save ${allergen} in Profile to apply the exclusion across chats.`
                : `I couldn’t find a ${cuisineAllergy.cuisine} dish that matches your saved preferences and excludes listed ${allergen}. Cross-contact is unknown. Save ${allergen} in Profile to apply the exclusion across chats.`)
            }
          } else if (restaurantRequest) {
            const { diet, excludeAllergens, maxEta } = cart.constraints
            const search = await execute('search_restaurants', {
              query: restaurantRequest, diet, exclude_allergens: excludeAllergens, max_eta_minutes: maxEta, limit: 30,
            })
            const venue = (search.restaurants as SearchVenue[] | undefined)
              ?.find(candidate => candidate.name.toLowerCase() === restaurantRequest.toLowerCase())
            if (search.error) text(String(search.error))
            else if (!venue) text(`I couldn’t find an available match for “${restaurantRequest}” in your city and within your preferences. What other restaurant or dish would you like?`)
            else {
              const list = distinctDishes(venue.matchingDishes, 3)
              menuRestaurantIds = [venue.id]
              text(`Here are options from **${venue.name}** that match your dietary preferences:\n\n${list.map(menuLine).join('\n')}\n\nWhich dish would you like from this restaurant?`)
            }
          } else if (allMenus) {
            const ids = previousReply?.role === 'assistant' ? previousReply.menuRestaurantIds : undefined
            if (!ids?.length) text('Which restaurants would you like to browse? Ask “What can I order now?” to see nearby options.')
            else {
              const { diet, excludeAllergens, maxEta, maxTotal, strictBudget } = cart.constraints
              for (const id of ids.slice(0, 3)) {
                const menu = await execute('get_menu', {
                  restaurant_id: id, diet, exclude_allergens: excludeAllergens, max_eta_minutes: maxEta,
                  max_total: Math.min(maxTotal ?? Infinity, profile.budgetPaise / 100), strict_budget: strictBudget && maxTotal !== undefined && maxTotal <= profile.budgetPaise / 100,
                })
                const dishes = (menu.dishes as (MenuDish & { eligible: boolean })[] | undefined)?.filter(dish => dish.eligible)
                const venue = menu.restaurant as { name: string } | undefined
                if (!dishes || !venue) text(`${menu.error ?? 'One menu is unavailable right now.'}\n\n`)
                else text(`### ${venue.name}\n\n${dishes.length ? dishes.map(menuLine).join('\n') : 'No available dishes match your preferences.'}\n\n`)
              }
              menuRestaurantIds = ids
              text('Tell me the dish and restaurant when you’re ready to add something.')
            }
          } else if (menuQuestion && cart.quote?.restaurantId) {
            const { diet, excludeAllergens, maxEta } = cart.constraints
            const menu = await execute('get_menu', {
              restaurant_id: cart.quote.restaurantId, diet, exclude_allergens: excludeAllergens, max_eta_minutes: maxEta,
              max_total: profile.budgetPaise / 100,
            })
            const dishes = menu.dishes as (MenuDish & { eligible: boolean })[] | undefined
            const venue = menu.restaurant as { name: string } | undefined
            if (!dishes || !venue) text(String(menu.error ?? 'I couldn’t check the menu right now.'))
            else {
              menuRestaurantIds = [cart.quote.restaurantId]
              const list = distinctDishes(dishes.filter(item => item.eligible).sort((a, b) => b.rating - a.rating), 6)
              text(list.length
                ? `Here are available dishes from **${venue.name}** that match your dietary preferences:\n\n${list.map(menuLine).join('\n')}`
                : `I couldn’t find any available dishes at ${venue.name} that match your preferences.`)
            }
          } else if (menuQuestion) {
            const search = await execute('search_restaurants', { limit: 3 })
            const venues = search.restaurants as SearchVenue[] | undefined
            if (!venues) text(String(search.error ?? 'I couldn’t check the catalogue right now.'))
            else if (!venues.length) text('I couldn’t find an open restaurant with dishes that fit your profile and budget.')
            else {
              menuRestaurantIds = venues.map(venue => venue.id)
              const sections = venues.map(venue => `### ${venue.name}\n\n${distinctDishes(venue.matchingDishes, 3).map(menuLine).join('\n')}`)
              text(`Here are options in **${city}** that fit your profile and budget.\n\n${sections.join('\n\n')}\n\nAsk for the full menus or tell me which dish you’d like.`)
            }
          } else if (choice && (sizeAnswer || mixedSizes || quotedPrice || dishSize || portionReply)) {
            const selections = (mixedSizes ?? [{ variant: sizeAnswer ?? dishSize ?? portionReply?.[1].toLowerCase() ?? priceChoices[0]?.variant,
              quantity: chosenCount ?? choice.quantity }]).flatMap(({ variant, quantity }) => {
              const option = choice.options.find(candidate => candidate.variant === variant)
              return option ? [{ option, quantity }] : []
            })
            if (cart.version !== choice.cartVersion) text('Your cart changed. Please ask for the dish again to see the current size options.')
            else if (priceChoices.length > 1) {
              pending = choice
              text(`More than one option costs ${rupees(priceChoices[0].pricePaise)}. Which version do you want?\n\n${variantQuestion(choice)}`)
              emit({ type: 'choice', kind: 'portion', options: choice.options.map(candidate => candidate.variant) })
            }
            else if (selections.length !== (mixedSizes?.length ?? 1)) {
              pending = choice
              text(`${quotedPrice ? 'That price isn’t among the current choices.' : 'One of those sizes isn’t available for this request.'}\n\n${variantQuestion(choice)}`)
              emit({ type: 'choice', kind: 'portion', options: choice.options.map(candidate => candidate.variant) })
            } else {
              const items = selections.map(({ option, quantity }) => ({ dish_id: option.dishId, quantity }))
              const edit = await execute('add_to_cart', { ...(mixedSizes ? { items } : items[0]), constraints: choice.constraints })
              if (changed) text(`I added ${selections.map(({ option, quantity }) => `${quantity} × ${option.name}`).join(' and ')} to your cart.`)
              else if (!budget.approval) {
                pending = choice
                text(cartEditError(edit, 'Those portions could not be added. Your cart is as it was.'))
              }
            }
          } else if (usualIntent) {
            const reorder = Boolean(usualIntent[1])
            const usual = await commerce.usualDish(userId)
            if (!usual) text('You don’t have a delivered order yet. What would you like to try?')
            else if (reorder && cart.lines.length) {
              pending = { kind: 'cart_review', expiresAt: new Date(clock().getTime() + 300000).toISOString() }
              text('Your cart already has items. Would you like to review what’s in it?')
            }
            else {
              const menu = await execute('get_menu', { restaurant_id: usual.restaurantId })
              const dishes = menu.dishes as (MenuDish & { eligible: boolean; blockedBy?: keyof typeof menuBlockers })[] | undefined
              const venue = menu.restaurant as { name: string } | undefined
              const current = dishes?.find(dish => dish.id === usual.dishId)
              if (!current?.eligible || !venue) {
                const reason = current?.blockedBy ? menuBlockers[current.blockedBy]
                  : menu.code === 'RESTAURANT_NOT_FOUND' ? 'that restaurant is outside your current delivery city'
                  : 'I couldn’t verify its menu availability'
                text(`I couldn’t reorder ${usual.name} because ${reason}. Your cart is unchanged.`)
              }
              else if (!reorder) {
                const label = usual.times > 1 ? 'Your most-ordered dish is' : 'A dish from your last delivered order is'
                const count = usual.times > 1 ? ` It appears in ${usual.times} of your recent delivered orders.` : ''
                text(`${label} ${current.name} from ${venue.name}.${count} Say “order my usual” to add ${usual.quantity} to your cart for review.`)
              } else {
                const edit = await execute('add_to_cart', { dish_id: current.id, quantity: usual.quantity })
                if (changed) text(`I added ${usual.quantity} × ${current.name} from ${venue.name} to your cart at the current price.`)
                else if (!budget.approval) text(String(edit.error ?? 'That dish could not be added.'))
              }
            }
          } else if (location && !location.listed) {
            const count = named?.quantity ?? 1
            text(`I couldn’t find ${dishName} listed in ${location.city}. What other dish would you like${count > 1 ? ` for ${count} servings` : ''}?`)
          } else if (location?.blockedAllergens.length && !timeChange) {
            const sources = location.blockedAllergens.map(tag => {
              const where = [
                profile.allergens.includes(tag) && 'Profile',
                chatAllergens.some(exclusion => exclusion === tag) && 'this chat',
                cartAllergens.some(exclusion => exclusion === tag) && 'the current cart',
              ].filter(Boolean).join(', ')
              return `${tag.replaceAll('_', ' ')} (${where})`
            })
            text(`I couldn’t add ${dishName}. The matching listings in ${location.city} contain a listed allergen excluded in your order settings: ${sources.join('; ')}.`)
          } else if (timeChange) {
            if (earlierOrder) text(`What maximum delivery time should I use for ${timeChange}?`)
            else text(`What quantity, budget and delivery time should I use to search for ${timeChange}?`)
          } else if (namedCartLines.length === 1) {
            const edit = await execute('add_to_cart', {
              dish_id: namedCartLines[0].dishId, operation: 'set', quantity: named?.quantity, constraints,
            })
            if (changed) text(`Updated ${namedCartLines[0].name} to ${named?.quantity}.`)
            else if (!budget.approval) text(cartEditError(edit, 'That quantity could not be updated.'))
          } else if (namedCartLines.length > 1) {
            text('Which size or version in your cart would you like to change?')
          } else if (constraints) {
            if (cart.lines.length && (quick || revised || !cart.quote?.restaurantId)) {
              text('You already have items in your cart. Say “review my cart” for a fresh preview, or tell me what you want to change.')
            } else {
              const { maxTotal, maxEta, strictBudget, diet } = cart.constraints
              const search = await execute('search_restaurants', {
                ...constraints, ...(quick ? { min_spice: 4, limit: 6 } : { query: named?.query, limit: 30 }),
                ...(diet && { diet }),
                ...(cartAllergens.length && { exclude_allergens: cartAllergens }),
                ...(maxEta !== undefined && { max_eta_minutes: Math.min(maxEta, constraints.max_eta_minutes ?? Infinity) }),
              })
              const venues = search.restaurants as SearchVenue[] | undefined
              if (!venues) text(String(search.error ?? 'I couldn’t check the catalogue. Try again in a moment.'))
              else {
                const count = named?.quantity ?? 1
                const requestLimit = constraints.max_total === undefined ? Infinity
                  : Math.round(constraints.max_total * 100) - Number(Boolean(constraints.strict_budget))
                const savedBudget = location?.budgetPaise ?? Infinity
                const cartLimit = maxTotal === undefined ? Infinity : Math.round(maxTotal * 100) - Number(Boolean(strictBudget))
                const limit = Math.min(requestLimit, savedBudget)
                const existingTotal = cart.quote?.totalPaise ?? 0
                const repeat = named && input.type === 'message' && /^(?:ek aur ba[ar]r?|fir se|phir se)\b/i.test(input.text)
                const latest = (searchElsewhere || repeat) && !cart.quote?.restaurantId
                  ? (await commerce.orderHistory(userId, 0)).orders.find(order => order.status !== 'CANCELLED') : undefined
                const originalRestaurant = searchElsewhere
                  ? cart.quote?.restaurantId ?? latest?.restaurantId
                  : undefined
                const preferredRestaurant = repeat && latest?.lines.some(line => menuDishName(line.name) === named.query) ? latest.restaurantId : undefined
                const allListings = venues.filter(venue => venue.id !== originalRestaurant)
                  .flatMap(venue => venue.matchingDishes
                    .filter(dish => !named || (matchesCatalogueName(menuDishName(dish.name), named.query) &&
                      (!named.variant || named.variant === menuVariant(dish.name))))
                    .map(dish => ({ ...dish, restaurant: venue.name, restaurantId: venue.id })))
                const listings = allListings.filter(dish => !cart.quote?.restaurantId || dish.restaurantId === cart.quote.restaurantId)
                const candidates = listings.filter(dish => existingTotal + dish.pricePaise * count <= limit)
                  .sort((a, b) => Number(b.restaurantId === preferredRestaurant) - Number(a.restaurantId === preferredRestaurant) ||
                    (count > 1 || named?.variant ? a.pricePaise - b.pricePaise : 0) ||
                    b.rating - a.rating || a.etaMinutes - b.etaMinutes || a.id.localeCompare(b.id))
                const match = candidates[0]
                const alternative = named && !match && (!listings.length || (hinglish && /^order /.test(message))) && cart.quote?.restaurantId
                  ? allListings.filter(dish => dish.restaurantId !== cart.quote?.restaurantId && dish.pricePaise * count <= Math.min(limit, cartLimit))
                    .sort((a, b) => a.pricePaise - b.pricePaise || a.etaMinutes - b.etaMinutes || a.id.localeCompare(b.id))[0]
                  : undefined
                const sizes = new Map<string, PendingVariant['options'][number]>()
                if (named && !named.variant && match) {
                  const includeVersions = Boolean(hinglish && count > 1)
                  const portionListings = includeVersions
                    ? listings.filter(dish => dish.restaurantId === match.restaurantId).sort((a, b) => a.pricePaise - b.pricePaise)
                    : candidates
                  for (const dish of portionListings) {
                    const variant = menuVariant(dish.name) ?? 'no size listed'
                    if ((includeVersions || isPortionSize(variant) || variant === 'no size listed') && !sizes.has(variant) &&
                      menuDishName(dish.name) === menuDishName(match.name)) {
                      sizes.set(variant, { variant, dishId: dish.id, name: dish.name, pricePaise: dish.pricePaise,
                        etaMinutes: dish.etaMinutes })
                    }
                  }
                }
                if (sizes.size > 1) {
                  for (const dish of [...candidates].sort((a, b) => a.pricePaise - b.pricePaise)) {
                    const variant = menuVariant(dish.name)
                    if ((variant === 'special' || variant === 'combo') && !sizes.has(variant) && menuDishName(dish.name) === menuDishName(match.name)) {
                      sizes.set(variant, { variant, dishId: dish.id, name: dish.name, pricePaise: dish.pricePaise, etaMinutes: dish.etaMinutes })
                    }
                  }
                  const question: PendingVariant = { kind: 'variant', expiresAt: new Date(clock().getTime() + 300000).toISOString(),
                    cartVersion: cart.version, quantity: count, constraints, options: [...sizes.values()] }
                  pending = question
                  text(variantQuestion(question))
                  emit({ type: 'choice', kind: 'portion', options: question.options.map(option => option.variant) })
                } else if (alternative) {
                  if (listings.length) text('Adding this item at your current restaurant would put the cart over your limit.\n\n')
                  await offerSwitch([{ dishId: alternative.id, quantity: count }], constraints)
                } else if (!match && quick) {
                  const milder = await execute('search_restaurants', { ...quick, limit: 1 })
                  const hasMilder = Array.isArray(milder.restaurants) && milder.restaurants.length > 0
                  text(typeof milder.error === 'string' ? 'I couldn’t finish checking alternatives. Your cart is unchanged.' : hasMilder
                    ? 'I found meals that fit your saved diet, allergen exclusions, budget and delivery limit, but none reach spice level 4/5. Try a milder request if your spice preference is flexible.'
                    : 'I couldn’t find a meal that fits your saved diet and allergen exclusions within that budget and delivery time. Try a different meal, budget or delivery window.')
                } else if (!match) {
                  const lowestTotal = Math.min(...listings.map(dish => existingTotal + dish.pricePaise * count))
                  if (listings.length && lowestTotal > savedBudget && savedBudget <= requestLimit) {
                    text(cartEditError({ proposedTotalPaise: lowestTotal, profileBudgetPaise: savedBudget }, 'Your cart is unchanged.'))
                  } else {
                    text(cart.lines.length ? `I couldn’t find ${count} × ${named?.query} in ${city} that fits your diet, listed allergen exclusions, and order limits. Your cart is unchanged.`
                      : `I couldn’t find an orderable match for ${count > 1 ? `${count} × ` : ''}${named?.query}${named?.variant ? ` (${named.variant})` : ''} within your city, preferences and budget${constraints.max_total === undefined ? '' : `, under ${rupees(constraints.max_total * 100)} total`}${constraints.max_eta_minutes === undefined ? '' : ` and within ${constraints.max_eta_minutes} minutes`}. Your cart is empty.`)
                  }
                } else {
                  const edit = await execute('add_to_cart', { dish_id: match.id, quantity: count, constraints })
                  if (changed) {
                    const allergy = quick?.exclude_allergens.length
                      ? ` The menu does not list ${quick.exclude_allergens.map(item => item.replaceAll('_', ' ')).join(' or ')} for this dish. Cross-contact is unknown.`
                      : named && match.allergens.length
                        ? ` The menu lists ${match.allergens.map(tag => tag.replaceAll('_', ' ')).join(', ')}.`
                        : ''
                    const diet = quick?.diet === 'veg' ? ' Vegetarian.' : quick?.diet === 'jain' ? ' Listed as Jain-friendly.' : ''
                    text(`I added ${count > 1 ? `${count} × ` : ''}${match.name} from ${match.restaurant} to your cart for ${rupees(match.pricePaise * count)}, with a ${match.etaMinutes}-minute estimate and spice level ${match.spiceLevel}/5.${diet}${allergy}`)
                  } else if (!budget.approval) text(cartEditError(edit, 'That dish could not be added.'))
                }
              }
            }
          } else if (meal) {
            if (cart.lines.length) {
              text('Your cart already has items. To add another dish, tell me its name or ask to review your cart.')
            } else {
              const search = await execute('search_restaurants', { ...meal, limit: 30 })
              const venues = search.restaurants as SearchVenue[] | undefined
              const names = dessert ? dessertNames : lightMeal ? lightMealNames : mealNames
              const match = venues?.flatMap(venue => venue.matchingDishes.filter(dish =>
                names.test(dish.name) && (!lightMeal || !/\((?:large|combo)\)$/i.test(dish.name)))
                .map(dish => ({ ...dish, restaurant: venue.name })))
                .sort((a, b) => b.rating - a.rating || a.etaMinutes - b.etaMinutes || a.id.localeCompare(b.id))[0]
              if (!venues) text(String(search.error ?? 'I couldn’t check the catalogue. Try again in a moment.'))
              else if (!match) text(dessert
                ? `I couldn’t find a dessert ${dessert.strict_budget ? 'under' : 'within'} ${rupees(dessert.max_total * 100)} in your city that matches your saved preferences. Your cart is unchanged.`
                : `I couldn’t find a ${lightMeal ? 'light meal' : 'meal'} that fits your preferences and budget. Your cart is unchanged.`)
              else {
                const edit = await execute('add_to_cart', { dish_id: match.id, constraints: meal })
                if (changed) {
                  const details = dietMeal
                    ? ` The menu doesn’t list ${dietMeal.exclude_allergens.map(item => item.replaceAll('_', ' ')).join(' or ')} for this dish. Cross-contact is unknown.`
                    : lightMeal ? ' The menu doesn’t provide portion sizes or nutrition information.' : ''
                  text(`I added ${match.name} from ${match.restaurant} for ${rupees(match.pricePaise)}.${details}`)
                } else if (!budget.approval) text(cartEditError(edit, 'That dish could not be added.'))
              }
            }
          } else if (milderSwap || moreSpice) {
            const quote = cart.quote
            const matching = quote?.lines.filter(line => moreSpice || milderSwap === 'it' || line.name.toLowerCase().includes(milderSwap ?? ''))
            const current = matching?.length === 1 ? matching[0] : undefined
            if (!cart.lines.length) text('Which dish would you like to look for? Your cart is empty.')
            else if (!quote?.restaurantId) text(cart.blocker?.message ?? 'I couldn’t check the current cart. Your cart is unchanged.')
            else if (!current) text(`Which item in your cart would you like to make ${moreSpice ? 'spicier' : 'milder'}?`)
            else {
              const { diet, excludeAllergens, maxEta, maxTotal, strictBudget } = cart.constraints
              const menu = await execute('get_menu', {
                restaurant_id: quote.restaurantId, diet, exclude_allergens: excludeAllergens, max_eta_minutes: maxEta,
              })
              const dishes = menu.dishes as (MenuDish & { eligible: boolean })[] | undefined
              const original = dishes?.find(dish => dish.id === current.dishId)
              if (!dishes) text(String(menu.error ?? 'I couldn’t check this restaurant’s menu.'))
              else if (!original) text('I couldn’t check the spice level of that item. Your cart is unchanged.')
              else {
                const unchangedTotal = quote.totalPaise - current.unitPricePaise * current.quantity
                const limit = maxTotal === undefined ? Infinity : Math.round(maxTotal * 100) - Number(Boolean(strictBudget))
                const replacement = dishes.filter(dish => dish.eligible && (moreSpice
                  ? dish.spiceLevel > original.spiceLevel && menuDishName(dish.name) === menuDishName(original.name) &&
                    menuVariant(dish.name) === menuVariant(original.name)
                  : dish.spiceLevel < original.spiceLevel && (milderSwap === 'it' || !dish.name.toLowerCase().includes(milderSwap ?? ''))) &&
                  unchangedTotal + dish.pricePaise * current.quantity <= limit &&
                  current.quantity + (cart.lines.find(line => line.dishId === dish.id)?.quantity ?? 0) <= 99)
                  .sort((a, b) => a.pricePaise - b.pricePaise || b.rating - a.rating || a.id.localeCompare(b.id))[0]
                if (!replacement) text(moreSpice
                  ? 'I couldn’t find a spicier version of that dish in the same size at this restaurant within your cart restrictions. Your cart is unchanged.'
                  : 'I couldn’t find a milder replacement at this restaurant within your cart restrictions. Your cart is unchanged.')
                else {
                  const edit = await execute('add_to_cart', { dish_id: current.dishId, operation: 'swap', replacement_dish_id: replacement.id })
                  if (changed) text(`I swapped ${current.name} for ${replacement.name} (spice ${replacement.spiceLevel}/5, ${moreSpice ? 'up' : 'down'} from ${original.spiceLevel}/5) and kept the same quantity.`)
                  else if (!budget.approval) text(cartEditError(edit, 'That swap could not be applied.'))
                }
              }
            }
          } else if (asksForCartPreview(message)) {
            if (!cart.lines.length) text('Your cart is empty. Add a dish before reviewing your order.')
            else pending = await showPreview(cart)
          } else if (message === 'double what is on the menu') {
            text('Which menu item should I order two of, or did you mean to double what’s already in your cart?')
          } else if (quantity !== null) {
            if (quantity === 0) text('Use “remove it” to take an item out of the cart, or give me a quantity from 1 to 99.')
            else if (!cart.lines.length) text('Your cart is empty. Which dish would you like to add?')
            else if (cart.lines.length > 1) {
              const options = cart.quote?.lines.map(line =>
                `- **${line.name}** · ${line.quantity} in cart · ${rupees(line.unitPricePaise)} each · about ${line.etaMinutes} min`)
              text(`Which dish would you like to change to ${quantity}?${options?.length ? `\n\n${options.join('\n')}` : ''}`)
            }
            else if (quantity > 99) text('Choose a quantity between 1 and 99.')
            else {
              const edit = await execute('add_to_cart', { dish_id: cart.lines[0].dishId, operation: 'set', quantity })
              if (changed) text(`Updated your cart to ${quantity}.`)
              else if (!budget.approval) text(cartEditError(edit, 'That quantity could not be updated.'))
            }
          } else if (!planner) {
            text('Free-form chat needs a model configured on the server. You can still use the meal examples or ask to add a dish by name with a price limit.')
          } else {
            const { tools } = await client.listTools(undefined, { signal, timeout: 5000 })
            // Keep space in the 60 second HTTP deadline for the cart refresh and preview.
            const deadline = AbortSignal.timeout(38000)
            const stopModel = new AbortController()
            modelSignal = AbortSignal.any([signal, deadline, stopModel.signal])
            let modelReply = ''
            try {
              modelUsed = true
              await planner({ city, savedProfile: { diet: profile.diet, allergens: profile.allergens }, chatAllergens, messages, tools: tools.filter(tool => modelTools.has(tool.name)).map(tool => ({
                name: tool.name, description: tool.description, inputSchema: tool.inputSchema,
              })), cart, execute, text: delta => { if (cart.lines.length || changed || reviewRequested || budget.approval) modelReply += delta; else text(delta) },
              signal: modelSignal, usage: usage => emit({ type: 'usage', ...usage }) })
              modelSignal.throwIfAborted()
            } catch (error) {
              stopModel.abort()
              await dispatch
              signal.throwIfAborted()
              const transient = deadline.aborted ||
                (error instanceof GenieProviderError && (error.status === 429 || (error.status ?? 0) >= 500))
              if (!transient || (!changed && !budget.approval && !blockedSwitch && !unauthorizedRemoval)) {
                if (deadline.aborted) throw new GenieModelTimeout()
                throw error
              }
              if (budget.approval || changed) {
                reply = ''
                modelReply = ''
                text(budget.approval ? 'The cart edit needs budget approval.' : 'The cart update went through.')
              }
            }
            if (blockedSwitch && !changed) {
              const { dish_id, items, operation, constraints: editFilters } = blockedSwitch
              const selection = cartSelectionSchema.safeParse(Array.isArray(items) && !dish_id
                ? items.map((item: { dish_id?: unknown; quantity?: unknown } | null) => ({ dishId: item?.dish_id, quantity: item?.quantity }))
                : [{ dishId: dish_id, quantity: blockedSwitch.quantity ?? 1 }])
              if (selection.success && (!operation || operation === 'add' || operation === 'replace_cart')) {
                await offerSwitch(selection.data, editFilters as Args | undefined)
              } else {
                text('I couldn’t verify the new selection. Your cart is unchanged. Tell me which dishes and quantities you want at the new restaurant.')
              }
            } else if (unauthorizedRemoval && !changed) {
              reviewRequested = false
              text('Your cart is unchanged. Tell me which dish you’d like to add, or use the cart controls to remove an item.')
            } else if (modelReply && !changed && !reviewRequested && !budget.approval) {
              text(modelReply)
            }
          }
          if (budget.approval) {
            pending = budget.approval
            text(`\n\nThe proposed total is ${rupees(pending.totalPaise)}. Approve this budget change to update the cart.`)
          }
          else if (changed || reviewRequested) {
            const updated = await readCart()
            if (updated.lines.length && !updated.blocker && updated.version === latestVersion) {
              if (reply) text('\n\n')
              else if (modelUsed && changed && updated.quote) text(`Your cart now contains ${cartItemNames(updated.quote)}.\n\n`)
              pending = await showPreview(updated)
            } else if (!reply && reviewRequested) text(updated.blocker?.message ?? 'Add a dish before reviewing your order.')
          }
        }
        await readCart()
        if (!reply) text('Tell me what you’d like to order or change.')
        messages = [...messages, { role: 'assistant' as const, text: reply, deliveryCity: city, ...(menuRestaurantIds && { menuRestaurantIds }), ...(mealSuggestions && { mealSuggestions }) }].slice(-32)
        await save(userId, messages, pending)
        emit({ type: 'approval', approval: publicApproval(pending) })
        emit({ type: 'complete', messages, modelUsed })
      } catch (error) {
        if (!acceptedMessages) throw error
        const explanation = failureMessage(error, signal)
        const messages = [...acceptedMessages, { role: 'assistant' as const, text: explanation, deliveryCity: acceptedMessages.at(-1)?.deliveryCity }].slice(-32)
        await save(userId, messages, null)
        emit({ type: 'error', text: explanation })
        emit({ type: 'complete', messages })
      } finally {
        active.delete(userId)
        await client.close().catch(() => {})
      }
    },
  }
}
