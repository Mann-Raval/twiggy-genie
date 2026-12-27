import { z } from 'zod'
import type { EditReceipt, Quote } from './commerce'

export const chatInput = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('message'), text: z.string().trim().min(1).max(1600) }),
  z.strictObject({ type: z.literal('approve'), approvalId: z.string().uuid() }),
  z.strictObject({ type: z.literal('quantity'), dishId: z.string().regex(/^D\d{4}$/), quantity: z.number().int().min(1).max(99),
    expectedVersion: z.number().int().nonnegative() }),
  z.strictObject({ type: z.literal('selection'), dishId: z.string().regex(/^D\d{4}$/), restaurantId: z.string().regex(/^R\d{3}$/) }),
])

export type ChatInput = z.infer<typeof chatInput>
export type MealSuggestion = { id: string; name: string; restaurantId: string; restaurant: string }
export type ChatMessage = { role: 'user' | 'assistant'; text: string; deliveryCity?: string; menuRestaurantIds?: string[]; mealSuggestions?: MealSuggestion[] }
export type ChatCart = EditReceipt & { blocker?: { code: string; message: string } | null }
export type ChatApproval = { id: string; kind: 'budget' | 'checkout' | 'second' | 'replace'; totalPaise: number; expiresAt: string; quote?: Quote }
export type ChatOrder = {
  orderId: string
  status: string
  totalPaise: number
  lines?: Quote['lines']
  placedAt?: string
  cancellableUntil?: string
}
export type ChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'trace'; tool: string; outcome: 'running' | 'done' | 'blocked'; elapsedMs?: number }
  | { type: 'cart'; cart: ChatCart }
  | { type: 'approval'; approval: ChatApproval | null }
  | { type: 'choice'; kind: 'portion'; options: string[] }
  | { type: 'order'; order: ChatOrder }
  | { type: 'usage'; inputTokens: number | null; outputTokens: number | null; model: string }
  | { type: 'complete'; messages: ChatMessage[]; modelUsed?: boolean }
  | { type: 'error'; text: string }
