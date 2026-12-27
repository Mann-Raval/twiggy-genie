import { and, desc, eq, gt, ilike, inArray, isNull, lte, ne, sql } from 'drizzle-orm'
import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import { catalogueNameTerms, matchesCatalogueName } from '../shared/commerce'
import { addressCityMismatch } from '../shared/profile'
import type { CartLine, Constraints, Quote, editSchema, searchSchema } from '../shared/commerce'
import type { Database } from './db'
import { budgetApprovals, carts, conversations, dishes, editReceipts, groupInvites, orders, previews, restaurants, users } from './schema'

type User = typeof users.$inferSelect
type Restaurant = typeof restaurants.$inferSelect
type Dish = typeof dishes.$inferSelect
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type Cart = typeof carts.$inferSelect
type Order = typeof orders.$inferSelect

const cityPoints: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867], Chennai: [13.0827, 80.2707], Pune: [18.5204, 73.8567],
}
const dietOrder = ['jain', 'veg', 'eggetarian', 'nonveg']
const paise = (value: number) => Math.round(value * 100)
const emptyCart = (userId: string): Cart => ({ userId, version: 0, lines: [], constraints: {} })
const emptyQuote: Quote = { restaurantId: null, lines: [], totalPaise: 0, etaMinutes: 0 }
const legacySchedule = { preparation: 12, dispatch: 24, delivery: 40 }
const newSchedule = { preparation: 60, dispatch: 72, delivery: 88 }

export class CommerceError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: object) {
    super(message)
  }
}

function isDietAllowed(dish: Dish, diet: string) {
  if (diet === 'jain') return dish.vegType === 'veg' && dish.jainFriendly
  if (diet === 'veg') return dish.vegType === 'veg'
  if (diet === 'eggetarian') return dish.vegType === 'veg' || dish.vegType === 'egg'
  return diet === 'nonveg' && ['veg', 'egg', 'nonveg'].includes(dish.vegType)
}

function etaMinutes(restaurant: Restaurant, dish: Dish, user: User) {
  const [lat, lng] = user.deliveryPoint ? [user.deliveryPoint.lat, user.deliveryPoint.lng] : cityPoints[user.city]
  const rad = Math.PI / 180
  const haversine = Math.sin((restaurant.lat - lat) * rad / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(restaurant.lat * rad) * Math.sin((restaurant.lng - lng) * rad / 2) ** 2
  return dish.prepMinutes + Math.ceil(6371 * 2 * Math.asin(Math.sqrt(Math.min(1, haversine))) * 3)
}

function budgetExceeded(total: number, user: User, constraints: Constraints) {
  if (total > user.budgetPaise) return true
  if (constraints.maxTotal === undefined) return false
  const max = paise(constraints.maxTotal)
  return constraints.strictBudget ? total >= max : total > max
}

function dishRestriction(dish: Dish, user: User, constraints: Constraints) {
  const excluded = [...user.allergens, ...(constraints.excludeAllergens ?? [])]
  if (dish.allergens.some(allergen => excluded.includes(allergen))) return 'allergen' as const
  if (!isDietAllowed(dish, user.diet) || (constraints.diet && !isDietAllowed(dish, constraints.diet))) return 'diet' as const
}

function isEligible(dish: Dish, user: User, constraints: Constraints) {
  return !dishRestriction(dish, user, constraints)
}

function tighten(previous: Constraints, next: Constraints = {}): Constraints {
  const budget = Math.min(previous.maxTotal ?? Infinity, next.maxTotal ?? Infinity)
  const eta = Math.min(previous.maxEta ?? Infinity, next.maxEta ?? Infinity)
  const diet = previous.diet && next.diet && dietOrder.indexOf(next.diet) < dietOrder.indexOf(previous.diet)
    ? next.diet : previous.diet ?? next.diet
  return {
    ...(diet ? { diet } : {}),
    excludeAllergens: [...new Set([...(previous.excludeAllergens ?? []), ...(next.excludeAllergens ?? [])])],
    ...(Number.isFinite(budget) ? {
      maxTotal: budget,
      strictBudget: Boolean((previous.maxTotal === budget && previous.strictBudget) || (next.maxTotal === budget && next.strictBudget)),
    } : {}),
    ...(Number.isFinite(eta) ? { maxEta: eta } : {}),
  }
}

export function createCommerce(db: Database, clock: () => Date = () => new Date()) {
  async function owned<T>(userId: string, action: (tx: Transaction, user: User) => Promise<T>) {
    return db.transaction(async tx => {
      const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update')
      if (!user) throw new CommerceError(401, 'UNAUTHENTICATED', 'Sign in to continue.')
      return action(tx, user)
    })
  }

  async function loadCart(tx: Transaction, userId: string) {
    return (await tx.select().from(carts).where(eq(carts.userId, userId)))[0] ?? emptyCart(userId)
  }

  async function activeGroup(tx: Transaction, owner: User, digest: string) {
    const [invite] = await tx.select().from(groupInvites).where(and(eq(groupInvites.userId, owner.id),
      eq(groupInvites.digest, digest), eq(groupInvites.profileRevision, owner.profileRevision), gt(groupInvites.expiresAt, clock())))
    if (!invite) throw new CommerceError(404, 'INVITE_CLOSED', 'This group invitation has closed. Ask the host for a fresh link.')
    return invite
  }

  async function sharedRestaurant(tx: Transaction, user: User, restaurantId: string) {
    const [venue] = await tx.select().from(restaurants).where(and(eq(restaurants.id, restaurantId),
      eq(restaurants.city, user.city), eq(restaurants.isOpen, true)))
    if (!venue) throw new CommerceError(409, 'INVITE_UNAVAILABLE', 'Choose an open restaurant in the delivery city.')
    return venue
  }

  async function saveCart(tx: Transaction, cart: Cart, restaurantId?: string | null) {
    await tx.insert(carts).values(cart).onConflictDoUpdate({ target: carts.userId, set: cart })
    await tx.update(previews).set({ active: false }).where(and(eq(previews.userId, cart.userId), eq(previews.active, true)))
    if (!cart.lines.length || restaurantId) {
      await tx.delete(groupInvites).where(and(eq(groupInvites.userId, cart.userId),
        cart.lines.length && restaurantId ? ne(groupInvites.restaurantId, restaurantId) : undefined))
    }
  }

  async function quote(tx: Transaction, user: User, cart: Cart, checkBudget = true): Promise<Quote> {
    if (!cart.lines.length) return emptyQuote
    const mismatch = addressCityMismatch(user.address, user.city)
    if (mismatch) throw new CommerceError(409, 'ADDRESS_CITY_MISMATCH', mismatch)
    const catalogue = await tx.select({ dish: dishes, restaurant: restaurants }).from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(inArray(dishes.id, cart.lines.map(line => line.dishId))).for('share')
    const rows = new Map(catalogue.map(row => [row.dish.id, row]))
    const restaurantId = catalogue[0]?.restaurant.id ?? null
    const lines = cart.lines.map(line => {
      const row = rows.get(line.dishId)
      if (!row || row.restaurant.city !== user.city) throw new CommerceError(409, 'DISH_UNAVAILABLE', 'This dish is unavailable in your city.')
      if (restaurantId !== row.restaurant.id) throw new CommerceError(409, 'RESTAURANT_MISMATCH', 'An order can include one restaurant.')
      if (!row.restaurant.isOpen) throw new CommerceError(409, 'RESTAURANT_CLOSED', 'This restaurant is closed.')
      if (!isEligible(row.dish, user, cart.constraints)) throw new CommerceError(409, 'UNSAFE_DISH', 'This dish conflicts with the current diet or allergen exclusions.')
      return { ...line, name: row.dish.name, unitPricePaise: row.dish.pricePaise, etaMinutes: etaMinutes(row.restaurant, row.dish, user) }
    })
    const totalPaise = lines.reduce((sum, line) => sum + line.quantity * line.unitPricePaise, 0)
    const eta = Math.max(...lines.map(line => line.etaMinutes))
    if (checkBudget && budgetExceeded(totalPaise, user, cart.constraints)) {
      throw new CommerceError(409, 'BUDGET_EXCEEDED', 'The proposed total exceeds the active budget.', { proposedTotalPaise: totalPaise })
    }
    if (cart.constraints.maxEta !== undefined && eta > cart.constraints.maxEta) {
      throw new CommerceError(409, 'ETA_EXCEEDED', 'The proposed order exceeds the delivery time limit.')
    }
    return { restaurantId, lines, totalPaise, etaMinutes: eta }
  }

  const presentOrder = (order: Order, now: Date) => {
    const { schedule = legacySchedule, ...quote } = order.snapshot
    const stages = [
      ['PLACED', 0], ['ACCEPTED', 5], ['PREPARING', schedule.preparation],
      ['OUT_FOR_DELIVERY', schedule.dispatch], ['DELIVERED', schedule.delivery],
    ] as const
    const at = (seconds: number) => new Date(order.placedAt.getTime() + seconds * 1000)
    const stopAt = order.cancelledAt ?? now
    const history = stages.map(([status, seconds]) => ({ status: status as string, at: at(seconds) }))
      .filter(event => event.at <= stopAt)
    if (order.cancelledAt) history.push({ status: 'CANCELLED', at: order.cancelledAt })
    return { orderId: order.id, ...quote, status: history.at(-1)?.status ?? 'PLACED', history,
      cancellableUntil: at(schedule.preparation), simulatedDeliveryAt: at(schedule.delivery) }
  }

  return {
    async orderHistory(userId: string, offset: number) {
      const limit = 20
      const rows = await db.select().from(orders).where(eq(orders.userId, userId))
        .orderBy(desc(orders.placedAt), desc(orders.id)).limit(limit + 1).offset(offset)
      const now = clock()
      return {
        orders: rows.slice(0, limit).map(row => ({ ...presentOrder(row, now), placedAt: row.placedAt })),
        nextOffset: rows.length > limit ? offset + limit : null,
      }
    },
    async namedDishLocation(userId: string, name: string, excludeAllergens: readonly string[] = []) {
      const [user] = await db.select({ city: users.city, budgetPaise: users.budgetPaise, allergens: users.allergens })
        .from(users).where(eq(users.id, userId))
      if (!user) return
      const terms = catalogueNameTerms(name)
      if (!terms.length) return
      const listings = await db.selectDistinct({ city: restaurants.city, name: dishes.name, allergens: dishes.allergens }).from(dishes)
        .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
        .where(and(...terms.map(term => ilike(dishes.name, `%${term}%`))))
      const matching = listings.filter(listing => matchesCatalogueName(listing.name, name))
      if (!matching.length) return
      const local = matching.filter(listing => listing.city === user.city)
      const excluded = new Set([...user.allergens, ...excludeAllergens])
      const conflicts = local.map(listing => listing.allergens.filter(allergen => excluded.has(allergen)))
      return {
        city: user.city,
        budgetPaise: user.budgetPaise,
        listed: local.length > 0,
        blockedAllergens: conflicts.length && conflicts.every(tags => tags.length) ? [...new Set(conflicts.flat())] : [],
      }
    },
    async usualDish(userId: string) {
      const deliveredBy = sql<Date>`${clock().toISOString()}::timestamptz -
        coalesce((${orders.snapshot}->'schedule'->>'delivery')::int, ${legacySchedule.delivery}) * interval '1 second'`
      const history = await db.select({ snapshot: orders.snapshot }).from(orders)
        .where(and(eq(orders.userId, userId), isNull(orders.cancelledAt), lte(orders.placedAt, deliveredBy)))
        .orderBy(desc(orders.placedAt), desc(orders.id)).limit(30)
      const picks = new Map<string, Quote['lines'][number] & { restaurantId: string; times: number }>()
      for (const { snapshot } of history) {
        if (!snapshot.restaurantId) continue
        for (const line of snapshot.lines) {
          const pick = picks.get(line.dishId)
          if (pick) pick.times += 1
          else picks.set(line.dishId, { ...line, restaurantId: snapshot.restaurantId, times: 1 })
        }
      }
      return [...picks.values()].sort((a, b) => b.times - a.times)[0]
    },
    async search(user: User, input: z.infer<typeof searchSchema>) {
      const catalogue = await db.select({ dish: dishes, restaurant: restaurants }).from(dishes)
        .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
        .where(and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true)))
      const compare = (a: { etaMinutes: number; rating: number; id: string }, b: typeof a) =>
        a.etaMinutes - b.etaMinutes || b.rating - a.rating || a.id.localeCompare(b.id)
      const grouped = new Map<string, { restaurant: Restaurant; dishes: (Dish & { etaMinutes: number })[] }>()
      const query = input.query
      for (const { dish, restaurant } of catalogue) {
        if (input.cuisine && !restaurant.cuisine.toLowerCase().includes(input.cuisine.toLowerCase())) continue
        if (query && ![restaurant.name, dish.name].some(name => matchesCatalogueName(name, query))) continue
        if (restaurant.rating < (input.minRating ?? 0) || dish.spiceLevel < (input.minSpice ?? 0)) continue
        if (!isEligible(dish, user, input) || budgetExceeded(dish.pricePaise, user, input)) continue
        const eta = etaMinutes(restaurant, dish, user)
        if (eta > (input.maxEta ?? Infinity)) continue
        let group = grouped.get(restaurant.id)
        if (!group) {
          group = { restaurant, dishes: [] }
          grouped.set(restaurant.id, group)
        }
        group.dishes.push({ ...dish, etaMinutes: eta })
      }
      const matches = [...grouped.values()].map(group => ({
        ...group.restaurant, matchingDishes: group.dishes.sort(compare), etaMinutes: Math.min(...group.dishes.map(dish => dish.etaMinutes)),
      })).sort(compare)
      const end = input.offset + input.limit
      return { restaurants: matches.slice(input.offset, end), count: matches.length, nextOffset: end < matches.length ? end : null }
    },
    async menu(user: User, restaurantId: string, constraints?: Constraints) {
      const [restaurant] = await db.select().from(restaurants).where(and(eq(restaurants.id, restaurantId), eq(restaurants.city, user.city)))
      if (!restaurant) throw new CommerceError(404, 'RESTAURANT_NOT_FOUND', 'No restaurant with that ID in your city.')
      const menu = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurantId)).orderBy(dishes.id)
      const entries = menu.map(dish => {
        const eta = etaMinutes(restaurant, dish, user)
        const blockedBy = !restaurant.isOpen ? 'closed' as const : dishRestriction(dish, user, constraints ?? {})
        const eligible = !blockedBy && (
          !constraints || (eta <= (constraints.maxEta ?? Infinity) && !budgetExceeded(dish.pricePaise, user, constraints))
        )
        return { ...dish, eligible, etaMinutes: eta, ...(blockedBy && { blockedBy }) }
      })
      return { restaurant, dishes: constraints ? entries.filter(dish => dish.eligible) : entries }
    },
    viewCart: (userId: string) => owned(userId, async (tx, user) => {
      const cart = await loadCart(tx, userId)
      try {
        return { ...cart, quote: await quote(tx, user, cart), blocker: null }
      } catch (error) {
        if (!(error instanceof CommerceError)) throw error
        return { ...cart, quote: null, blocker: { code: error.code, message: error.message } }
      }
    }),
    quoteCartReplacement: (userId: string, expectedVersion: number, selection: CartLine[], constraints?: Constraints) =>
      owned(userId, async (tx, user) => {
        const cart = await loadCart(tx, userId)
        if (cart.version !== expectedVersion) throw new CommerceError(409, 'STALE_CART', 'The cart changed. Ask for a fresh switch offer.')
        const counts = new Map<string, number>()
        for (const item of selection) counts.set(item.dishId, (counts.get(item.dishId) ?? 0) + item.quantity)
        if ([...counts.values()].some(quantity => quantity > 99)) throw new CommerceError(409, 'QUANTITY_LIMIT', 'Maximum quantity is 99 per item.')
        const lines = [...counts].map(([dishId, quantity]) => ({ dishId, quantity }))
        const proposed = await quote(tx, user, { ...cart, lines, constraints: tighten(cart.constraints, constraints) })
        const [venue] = await tx.select({ name: restaurants.name }).from(restaurants).where(eq(restaurants.id, proposed.restaurantId!))
        return { proposed, restaurant: venue.name }
      }),
    clearCart: (userId: string, expectedVersion: number) => owned(userId, async tx => {
      const cart = await loadCart(tx, userId)
      if (cart.version !== expectedVersion) throw new CommerceError(409, 'STALE_CART', 'The cart changed. Refresh and try again.')
      const empty = { ...emptyCart(userId), version: cart.version + 1 }
      await saveCart(tx, empty)
      await tx.update(conversations).set({ pending: null }).where(eq(conversations.userId, userId))
      return { ...empty, quote: emptyQuote, blocker: null }
    }),
    groupOwner: async (digest: string) => {
      const [invite] = await db.select({ userId: groupInvites.userId }).from(groupInvites)
        .where(and(eq(groupInvites.digest, digest), gt(groupInvites.expiresAt, clock())))
      if (!invite) throw new CommerceError(404, 'INVITE_CLOSED', 'This group invitation has closed. Ask the host for a fresh link.')
      return invite.userId
    },
    groupStatus: (userId: string) => owned(userId, async (tx, user) => {
      const [invite] = await tx.select({ expiresAt: groupInvites.expiresAt, restaurantId: groupInvites.restaurantId }).from(groupInvites)
        .where(and(eq(groupInvites.userId, userId), eq(groupInvites.profileRevision, user.profileRevision), gt(groupInvites.expiresAt, clock())))
      return invite ?? { expiresAt: null }
    }),
    openGroup: (userId: string, digest: string, selectedId?: string) => owned(userId, async (tx, user) => {
      const cart = await loadCart(tx, userId)
      const current = await quote(tx, user, cart)
      const restaurantId = current.restaurantId ?? selectedId
      if (!restaurantId) throw new CommerceError(409, 'RESTAURANT_REQUIRED', 'Choose a restaurant for your group.')
      if (selectedId && selectedId !== restaurantId) throw new CommerceError(409, 'RESTAURANT_MISMATCH', 'Invite friends to the restaurant already in your cart.')
      await sharedRestaurant(tx, user, restaurantId)
      const values = { digest, restaurantId, profileRevision: user.profileRevision,
        expiresAt: new Date(clock().getTime() + 60 * 60 * 1000) }
      await tx.insert(groupInvites).values({ ...values, userId }).onConflictDoUpdate({ target: groupInvites.userId, set: values })
      return { expiresAt: values.expiresAt }
    }),
    closeGroup: (userId: string) => owned(userId, async tx => {
      await tx.delete(groupInvites).where(eq(groupInvites.userId, userId))
    }),
    groupMenu: (userId: string, digest: string) => owned(userId, async (tx, user) => {
      const invite = await activeGroup(tx, user, digest)
      const cart = await loadCart(tx, userId)
      const current = await quote(tx, user, cart)
      const venue = await sharedRestaurant(tx, user, invite.restaurantId)
      if (current.restaurantId && current.restaurantId !== venue.id) throw new CommerceError(409, 'INVITE_UNAVAILABLE', 'The host’s cart uses a different restaurant.')
      const menu = await tx.select().from(dishes).where(eq(dishes.restaurantId, invite.restaurantId)).orderBy(dishes.name, dishes.pricePaise)
      const quantities = new Map(cart.lines.map(line => [line.dishId, line.quantity]))
      return { restaurant: { name: venue.name, cuisine: venue.cuisine }, totalPaise: current.totalPaise,
        dishes: menu.filter(dish => isEligible(dish, user, cart.constraints) && etaMinutes(venue, dish, user) <= (cart.constraints.maxEta ?? Infinity))
          .map(dish => {
            const inCart = quantities.get(dish.id) ?? 0
            const blockedBy = inCart >= 99 ? 'quantity' : budgetExceeded(current.totalPaise + dish.pricePaise, user, cart.constraints) ? 'budget' : null
            return { id: dish.id, name: dish.name, pricePaise: dish.pricePaise, allergens: dish.allergens, inCart, blockedBy }
          }) }
    }),
    async editCart(userId: string, input: z.infer<typeof editSchema>, inviteDigest?: string) {
      const result = await owned(userId, async (tx, user) => {
        const { requestId, budgetChallenge, ...edit } = input
        if (inviteDigest) {
          const invite = await activeGroup(tx, user, inviteDigest)
          if (input.operation !== 'add' || !input.dishId) throw new CommerceError(400, 'GROUP_ADD_ONLY', 'Guests can add dishes.')
          const [dish] = await tx.select({ restaurantId: dishes.restaurantId }).from(dishes).where(eq(dishes.id, input.dishId))
          if (dish?.restaurantId !== invite.restaurantId) throw new CommerceError(409, 'RESTAURANT_MISMATCH', 'Choose a dish from the shared restaurant.')
        }
        if (requestId) {
          const [receipt] = await tx.select().from(editReceipts).where(and(eq(editReceipts.userId, userId), eq(editReceipts.requestId, requestId)))
          if (receipt) {
            if (!isDeepStrictEqual(receipt.input, input)) throw new CommerceError(409, 'REQUEST_ID_REUSED', 'Use a new request ID for a different edit.')
            return receipt.result
          }
        }
        const cart = await loadCart(tx, userId)
        if (input.expectedVersion !== undefined && input.expectedVersion !== cart.version) {
          throw new CommerceError(409, 'STALE_CART', 'The cart changed. Refresh and try again.')
        }
        const counts = new Map((input.operation === 'replace_cart' ? [] : cart.lines).map(line => [line.dishId, line.quantity]))
        if (input.items) {
          for (const item of input.items) counts.set(item.dishId, (counts.get(item.dishId) ?? 0) + item.quantity)
        } else {
          const dishId = input.dishId!
          const old = counts.get(dishId) ?? 0
          if (input.operation === 'remove') counts.delete(dishId)
          if (input.operation === 'set' || input.operation === 'replace_cart') counts.set(dishId, input.quantity)
          if (input.operation === 'add') counts.set(dishId, old + input.quantity)
          if (input.operation === 'swap') {
            if (!old) throw new CommerceError(409, 'LINE_MISSING', 'That item is no longer in the cart.')
            const replacement = input.replacementDishId!
            counts.delete(dishId)
            counts.set(replacement, (counts.get(replacement) ?? 0) + old)
          }
        }
        if ([...counts.values()].some(value => value > 99)) throw new CommerceError(409, 'QUANTITY_LIMIT', 'Maximum quantity is 99 per item.')
        const lines = [...counts].map(([dishId, quantity]) => ({ dishId, quantity }))
        const updated = { ...cart, lines, version: cart.version + 1, constraints: lines.length ? tighten(cart.constraints, input.constraints) : {} }
        const priced = input.operation === 'remove' ? null : await quote(tx, user, updated, false)
        if (input.operation === 'replace_cart' && priced?.totalPaise !== input.expectedTotalPaise) {
          throw new CommerceError(409, 'CART_PRICE_CHANGED', 'The price changed. Ask for a fresh replacement offer.')
        }
        if (priced && priced.totalPaise > user.budgetPaise) {
          throw new CommerceError(409, 'BUDGET_EXCEEDED', 'The proposed total exceeds the profile budget.', {
            proposedTotalPaise: priced.totalPaise, profileBudgetPaise: user.budgetPaise,
          })
        }
        if (budgetChallenge) {
          const [approval] = await tx.select().from(budgetApprovals).where(and(eq(budgetApprovals.userId, userId), eq(budgetApprovals.id, budgetChallenge)))
          if (!priced || !approval || approval.version !== cart.version || approval.profileRevision !== user.profileRevision ||
              approval.expiresAt <= clock() || approval.totalPaise !== priced.totalPaise || !isDeepStrictEqual(approval.input, edit)) {
            throw new CommerceError(409, 'INVALID_BUDGET_CHALLENGE', 'Request a fresh budget approval for this cart edit.')
          }
          updated.constraints.maxTotal = priced.totalPaise / 100
          updated.constraints.strictBudget = false
        } else if (priced && budgetExceeded(priced.totalPaise, user, updated.constraints)) {
          if (inviteDigest) throw new CommerceError(409, 'BUDGET_EXCEEDED', 'That addition exceeds the host’s current order budget.')
          const [approval] = await tx.insert(budgetApprovals).values({
            userId, input: edit, version: cart.version, profileRevision: user.profileRevision,
            totalPaise: priced.totalPaise, expiresAt: new Date(clock().getTime() + 120000),
          }).returning()
          return new CommerceError(409, 'BUDGET_EXCEEDED', 'Confirm the proposed total before raising the order limit.', {
            proposedTotalPaise: priced.totalPaise, budgetChallenge: approval.id, expiresAt: approval.expiresAt.toISOString(),
          })
        }
        await saveCart(tx, updated, priced?.restaurantId)
        if (input.operation === 'remove' || inviteDigest) await tx.update(conversations).set({ pending: null }).where(eq(conversations.userId, userId))
        const receipt = { lines: updated.lines, version: updated.version, constraints: updated.constraints, quote: priced }
        if (requestId) await tx.insert(editReceipts).values({ userId, requestId, input, result: receipt })
        return receipt
      })
      if (result instanceof CommerceError) throw result
      return result
    },
    preview: (userId: string, expectedVersion?: number) => owned(userId, async (tx, user) => {
      const cart = await loadCart(tx, userId)
      if (expectedVersion !== undefined && expectedVersion !== cart.version) throw new CommerceError(409, 'STALE_CART', 'Refresh the cart before previewing.')
      if (!cart.lines.length) throw new CommerceError(409, 'EMPTY_CART', 'Add a dish before checking out.')
      const snapshot = await quote(tx, user, cart)
      await tx.update(previews).set({ active: false }).where(and(eq(previews.userId, userId), eq(previews.active, true)))
      const [preview] = await tx.insert(previews).values({
        userId, version: cart.version, snapshot, profileRevision: user.profileRevision,
        expiresAt: new Date(clock().getTime() + 300000),
      }).returning()
      return { ...snapshot, confirmationId: preview.id, expiresAt: preview.expiresAt, requiresSecondApproval: snapshot.totalPaise > 200000 }
    }),
    place: (userId: string, confirmationId: string, secondChallenge?: string) => owned(userId, async (tx, user) => {
      const [preview] = await tx.select().from(previews).where(and(eq(previews.id, confirmationId), eq(previews.userId, userId)))
      const now = clock()
      const cart = await loadCart(tx, userId)
      if (!preview?.active || preview.expiresAt <= now || preview.version !== cart.version || preview.profileRevision !== user.profileRevision) {
        throw new CommerceError(409, 'INVALID_CONFIRMATION', 'Get a fresh preview and confirm it before ordering.')
      }
      const snapshot = await quote(tx, user, cart)
      if (!isDeepStrictEqual(snapshot, preview.snapshot)) throw new CommerceError(409, 'INVALID_CONFIRMATION', 'The order changed. Get a fresh preview.')
      if (snapshot.totalPaise > 200000 && (!preview.challenge || preview.challenge !== secondChallenge)) {
        if (secondChallenge) throw new CommerceError(409, 'INVALID_SECOND_CONFIRMATION', 'Review the high-value order before confirming.')
        const challenge = preview.challenge ?? crypto.randomUUID()
        await tx.update(previews).set({ challenge }).where(eq(previews.id, preview.id))
        return { code: 'SECOND_CONFIRMATION_REQUIRED' as const, secondConfirmationChallenge: challenge, totalPaise: snapshot.totalPaise }
      }
      const [order] = await tx.insert(orders).values({ userId, previewId: preview.id, address: user.address,
        snapshot: { ...snapshot, schedule: newSchedule }, placedAt: now }).returning()
      await saveCart(tx, { ...emptyCart(userId), version: cart.version + 1 })
      return presentOrder(order, now)
    }),
    track: (userId: string, orderId: string) => owned(userId, async tx => {
      const [order] = await tx.select().from(orders).where(and(eq(orders.userId, userId), eq(orders.id, orderId)))
      if (!order) throw new CommerceError(404, 'ORDER_NOT_FOUND', 'Order not found.')
      return presentOrder(order, clock())
    }),
    cancel: (userId: string, orderId: string) => owned(userId, async tx => {
      const [order] = await tx.select().from(orders).where(and(eq(orders.userId, userId), eq(orders.id, orderId)))
      if (!order) throw new CommerceError(404, 'ORDER_NOT_FOUND', 'Order not found.')
      const now = clock()
      const state = presentOrder(order, now)
      if (state.status === 'CANCELLED') return state
      if (!['PLACED', 'ACCEPTED'].includes(state.status)) throw new CommerceError(409, 'CANCELLATION_CLOSED', 'Preparation has already started.')
      await tx.update(orders).set({ cancelledAt: now }).where(eq(orders.id, orderId))
      return presentOrder({ ...order, cancelledAt: now }, now)
    }),
  }
}
