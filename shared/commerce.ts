import { z } from 'zod'
import { allergenSchema, diets } from './profile'

export function catalogueNameTerms(name: string): string[] {
  return name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

export function matchesCatalogueName(name: string, query: string) {
  if (name.toLowerCase().includes(query.toLowerCase())) return true
  const terms = catalogueNameTerms(query)
  if (terms.length < 2) return false
  const nameTerms = catalogueNameTerms(name)
  return terms.every(term => nameTerms.includes(term))
}

const dishId = z.string().regex(/^D\d{4}$/)
const positivePrice = z.number().positive().max(100000).refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-7)
export const constraintsSchema = z.object({
  diet: z.enum(diets).optional(),
  excludeAllergens: z.array(allergenSchema).max(20).optional(),
  maxTotal: positivePrice.optional(),
  strictBudget: z.boolean().optional(),
  maxEta: z.number().int().min(1).max(300).optional(),
}).strict()
export const searchSchema = constraintsSchema.extend({
  query: z.string().trim().max(120).optional(),
  cuisine: z.string().trim().max(80).optional(),
  minRating: z.number().min(0).max(5).optional(),
  minSpice: z.number().int().min(0).max(5).optional(),
  limit: z.number().int().min(1).max(30).default(10),
  offset: z.number().int().min(0).max(3000).default(0),
})
const editQuantity = z.number().int().min(1).max(99)
export const cartSelectionSchema = z.array(z.strictObject({ dishId, quantity: editQuantity })).min(1).max(12)
export const editSchema = z.object({
  dishId: dishId.optional(),
  items: cartSelectionSchema.min(2).optional(),
  quantity: editQuantity.default(1),
  operation: z.enum(['add', 'set', 'remove', 'swap', 'replace_cart']).default('add'),
  replacementDishId: dishId.optional(),
  expectedVersion: z.number().int().nonnegative().optional(),
  expectedTotalPaise: z.number().int().positive().optional(),
  constraints: constraintsSchema.optional(),
  requestId: z.string().min(1).max(100).optional(),
  budgetChallenge: z.string().uuid().optional(),
}).strict().refine(input => {
  if (input.operation === 'replace_cart' && (input.expectedVersion === undefined || input.expectedTotalPaise === undefined)) return false
  return input.items
    ? !input.dishId && (input.operation === 'add' || input.operation === 'replace_cart') && input.quantity === 1 && !input.replacementDishId
    : !!input.dishId && (input.operation === 'swap' ? !!input.replacementDishId : !input.replacementDishId)
})

export type Constraints = z.infer<typeof constraintsSchema>
export type CartLine = { dishId: string; quantity: number }
export type Quote = {
  restaurantId: string | null
  lines: (CartLine & { name: string; unitPricePaise: number; etaMinutes: number })[]
  totalPaise: number
  etaMinutes: number
}
export type CartEdit = z.infer<typeof editSchema>
export type EditReceipt = {
  version: number
  lines: CartLine[]
  constraints: Constraints
  quote: Quote | null
}
