import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import type { Request, Response } from 'express'
import { editSchema, searchSchema } from '../shared/commerce'
import { allergenSchema, diets } from '../shared/profile'
import { CommerceError, type createCommerce } from './commerce'
import type { users } from './schema'

const uuid = z.string().uuid()
const dishId = z.string().regex(/^D\d{4}$/)
const restaurantId = z.string().regex(/^R\d{3}$/)
const version = z.number().int().nonnegative()
const eta = z.number().int().positive().max(300)
const filters = z.object({
  diet: z.enum(diets).optional(),
  exclude_allergens: z.array(allergenSchema).max(20).optional(),
  max_total: z.number().positive().max(100000).optional(),
  strict_budget: z.boolean().optional(),
  max_eta_minutes: eta.optional(),
})
const inputConstraints = (input: z.infer<typeof filters>) => ({
  ...(input.diet === undefined ? {} : { diet: input.diet }),
  ...(input.exclude_allergens === undefined ? {} : { excludeAllergens: input.exclude_allergens }),
  ...(input.max_total === undefined ? {} : { maxTotal: input.max_total }),
  ...(input.strict_budget === undefined ? {} : { strictBudget: input.strict_budget }),
  ...(input.max_eta_minutes === undefined ? {} : { maxEta: input.max_eta_minutes }),
})
export function parseCartToolConstraints(input: unknown) {
  return inputConstraints(filters.strict().parse(input ?? {}))
}

const restaurant = z.object({
  id: restaurantId, name: z.string(), city: z.string(), cuisine: z.string(),
  rating: z.number(), openHours: z.string(), isOpen: z.boolean(), priceBand: z.number(),
})
const dish = z.object({
  id: dishId, name: z.string(), restaurantId, vegType: z.enum(['veg', 'egg', 'nonveg']),
  jainFriendly: z.boolean(), allergens: z.array(z.string()), spiceLevel: z.number(),
  pricePaise: z.number().int(), prepMinutes: z.number(), rating: z.number(), etaMinutes: z.number(),
})
const cartLine = z.object({ dishId, quantity: z.number().int() })
const quote = z.object({
  restaurantId: restaurantId.nullable(),
  lines: z.array(cartLine.extend({ name: z.string(), unitPricePaise: z.number().int(), etaMinutes: z.number() })),
  totalPaise: z.number().int(), etaMinutes: z.number(),
})
const cart = z.object({
  version, lines: z.array(cartLine), quote: quote.nullable(),
  constraints: z.object({
    diet: z.enum(diets).optional(), excludeAllergens: z.array(z.string()).optional(),
    maxTotal: z.number().optional(), strictBudget: z.boolean().optional(), maxEta: z.number().optional(),
  }),
  blocker: z.object({ code: z.string(), message: z.string() }).nullish(),
})
const lifecycle = z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'])
const order = quote.extend({
  orderId: uuid, status: lifecycle, history: z.array(z.object({ status: lifecycle, at: z.string().datetime() })),
  simulatedDeliveryAt: z.string().datetime(), cancellableUntil: z.string().datetime(),
})

function result<T extends z.ZodObject>(schema: T, payload: unknown): CallToolResult {
  // Strip fields outside the published output contract before passing data to a model.
  const structuredContent = schema.parse(JSON.parse(JSON.stringify(payload)))
  return { structuredContent, content: [{ type: 'text', text: JSON.stringify(structuredContent) }] }
}

async function call(action: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await action()
  } catch (error) {
    const payload = error instanceof CommerceError
      ? { code: error.code, error: error.message, ...error.details }
      : error instanceof z.ZodError ? { code: 'VALIDATION_FAILED', error: 'Input or output failed schema validation.' }
      : { code: 'INTERNAL_ERROR', error: 'The commerce request could not be completed.' }
    if (!(error instanceof CommerceError)) console.error('MCP failed', error instanceof Error ? error.name : 'unknown error')
    return { isError: true, content: [{ type: 'text', text: JSON.stringify(payload) }] }
  }
}

const searchOutput = z.object({
  restaurants: z.array(restaurant.extend({ etaMinutes: z.number(), matchingDishes: z.array(dish) })),
  count: z.number().int(), nextOffset: z.number().int().nullable(),
})
const menuOutput = z.object({
  restaurant, dishes: z.array(dish.extend({ eligible: z.boolean(), blockedBy: z.enum(['closed', 'allergen', 'diet']).optional() })),
})
const previewOutput = quote.extend({
  confirmation_id: uuid, expires_at: z.string().datetime(), requires_second_approval: z.boolean(),
})
const placementOutput = z.object({ order: order.optional(), second_confirmation: z.object({
  code: z.literal('SECOND_CONFIRMATION_REQUIRED'), challenge: uuid, totalPaise: z.number().int(),
}).optional() })

export async function serveMcp(req: Request, res: Response, commerce: ReturnType<typeof createCommerce>, user: typeof users.$inferSelect) {
  const server = new McpServer({ name: 'twiggy-genie', version: '0.3.0' })
  const readOnly = { readOnlyHint: true, openWorldHint: false }
  const mutation = { readOnlyHint: false, openWorldHint: false }

  server.registerTool('search_restaurants', {
    description: 'Search open restaurants in your city. Every returned matching dish meets the filters and profile restrictions. max_total is in rupees; returned prices are in paise.',
    inputSchema: filters.extend({
      query: z.string().trim().max(120).optional(), cuisine: z.string().trim().max(80).optional(),
      min_rating: z.number().min(0).max(5).optional(), min_spice: z.number().int().min(0).max(5).optional(),
      limit: z.number().int().min(1).max(30).optional(), offset: z.number().int().min(0).max(3000).optional(),
    }).strict(), outputSchema: searchOutput, annotations: readOnly,
  }, input => call(async () => result(searchOutput, await commerce.search(user, searchSchema.parse({
    ...inputConstraints(input), query: input.query, cuisine: input.cuisine, minRating: input.min_rating,
    minSpice: input.min_spice, limit: input.limit, offset: input.offset,
  })))))

  server.registerTool('get_menu', {
    description: 'Read the menu and availability of a restaurant in your city. Items flagged ineligible conflict with your ordering profile or cannot be ordered.',
    inputSchema: filters.extend({ restaurant_id: restaurantId }).strict(), outputSchema: menuOutput, annotations: readOnly,
  }, input => call(async () => {
    const constraints = inputConstraints(input)
    return result(menuOutput, await commerce.menu(user, input.restaurant_id, Object.keys(constraints).length ? constraints : undefined))
  }))

  server.registerTool('add_to_cart', {
    description: 'Add, set, remove or atomically swap a dish. Use items without dish_id to add multiple dishes from one restaurant. To replace all items, obtain explicit consent and pass replace_cart with the current expected_version and agreed expected_total_paise. Include active request constraints. Reuse request_id only for an identical edit. Obtain explicit consent before retrying with a budget_challenge.',
    inputSchema: z.object({
      dish_id: dishId.optional(), quantity: z.number().int().min(1).max(99).optional(),
      items: z.array(z.strictObject({ dish_id: dishId, quantity: z.number().int().min(1).max(99) })).min(2).max(12).optional(),
      operation: z.enum(['add', 'set', 'remove', 'swap', 'replace_cart']).optional(), replacement_dish_id: dishId.optional(),
      expected_version: version.optional(), expected_total_paise: z.number().int().positive().optional(), constraints: filters.strict().optional(),
      request_id: z.string().min(1).max(100).optional(), budget_challenge: uuid.optional(),
    }).strict().refine(input => {
      if (input.operation === 'replace_cart' && (input.expected_version === undefined || input.expected_total_paise === undefined)) return false
      return input.items
        ? !input.dish_id && (!input.operation || input.operation === 'add' || input.operation === 'replace_cart') && input.quantity === undefined && !input.replacement_dish_id
        : !!input.dish_id
    }), outputSchema: cart, annotations: mutation,
  }, input => call(async () => result(cart, await commerce.editCart(user.id, editSchema.parse({
    dishId: input.dish_id,
    ...(input.items && { items: input.items.map(item => ({ dishId: item.dish_id, quantity: item.quantity })) }),
    ...Object.fromEntries(Object.entries({
      quantity: input.quantity, operation: input.operation, replacementDishId: input.replacement_dish_id,
      expectedVersion: input.expected_version, expectedTotalPaise: input.expected_total_paise,
      constraints: input.constraints ? inputConstraints(input.constraints) : undefined,
      requestId: input.request_id, budgetChallenge: input.budget_challenge,
    }).filter(([, value]) => value !== undefined)),
  })))))

  server.registerTool('view_cart', {
    description: 'Read your versioned cart, prices, delivery estimate and checkout blockers.',
    inputSchema: z.strictObject({}), outputSchema: cart, annotations: readOnly,
  }, () => call(async () => result(cart, await commerce.viewCart(user.id))))

  server.registerTool('preview_order', {
    description: 'Create a five-minute order preview. Present the total and obtain explicit user approval before placement.',
    inputSchema: z.strictObject({ expected_version: version.optional() }), outputSchema: previewOutput, annotations: mutation,
  }, input => call(async () => {
    const preview = await commerce.preview(user.id, input.expected_version)
    return result(previewOutput, { ...preview, confirmation_id: preview.confirmationId, expires_at: preview.expiresAt,
      requires_second_approval: preview.requiresSecondApproval })
  }))

  server.registerTool('place_order', {
    description: 'Place the current preview after user approval. If a second_confirmation challenge is returned, show the total and obtain separate approval before retrying with it.',
    inputSchema: z.strictObject({ confirmation_id: uuid, second_confirmation_challenge: uuid.optional() }),
    outputSchema: placementOutput, annotations: { ...mutation, destructiveHint: true },
  }, input => call(async () => {
    const outcome = await commerce.place(user.id, input.confirmation_id, input.second_confirmation_challenge)
    return result(placementOutput, 'code' in outcome
      ? { second_confirmation: { code: outcome.code, challenge: outcome.secondConfirmationChallenge, totalPaise: outcome.totalPaise } }
      : { order: outcome })
  }))

  server.registerTool('track_order', {
    description: 'Read the status and simulated delivery history of one of your orders.',
    inputSchema: z.strictObject({ order_id: uuid }), outputSchema: order, annotations: readOnly,
  }, input => call(async () => result(order, await commerce.track(user.id, input.order_id))))

  server.registerTool('cancel_order', {
    description: 'Cancel one of your orders while it is still placed or accepted.',
    inputSchema: z.strictObject({ order_id: uuid }), outputSchema: order, annotations: { ...mutation, destructiveHint: true },
  }, input => call(async () => result(order, await commerce.cancel(user.id, input.order_id))))

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.once('close', () => { void server.close().catch(() => {}) })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
}
