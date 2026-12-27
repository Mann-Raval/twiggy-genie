import { sql } from 'drizzle-orm'
import { check, integer, pgTable, text, timestamp, uuid, boolean, doublePrecision, index, jsonb, unique } from 'drizzle-orm/pg-core'
import type { CartEdit, CartLine, Constraints, EditReceipt, Quote } from '../shared/commerce'
import type { ChatApproval, ChatMessage } from '../shared/chat'

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().unique(),
  passwordHash: text('password_hash'),
  address: text(),
  deliveryPoint: jsonb('delivery_point').$type<{ lat: number; lng: number }>(),
  city: text().notNull(),
  diet: text().notNull(),
  allergens: text().array().notNull(),
  budgetPaise: integer('budget_paise').notNull(),
  profileRevision: integer('profile_revision').notNull().default(0),
}, table => [check('positive_budget', sql`${table.budgetPaise} > 0`)])

export const credentials = pgTable('credentials', {
  digest: text().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text({ enum: ['session', 'bearer'] }).notNull(),
  label: text().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, table => [index('credentials_user_idx').on(table.userId)])

export const restaurants = pgTable('restaurants', {
  id: text().primaryKey(),
  name: text().notNull(),
  city: text().notNull(),
  cuisine: text().notNull(),
  lat: doublePrecision().notNull(),
  lng: doublePrecision().notNull(),
  rating: doublePrecision().notNull(),
  openHours: text('open_hours').notNull(),
  isOpen: boolean('is_open').notNull(),
  priceBand: integer('price_band').notNull(),
}, table => [index('restaurants_city_idx').on(table.city)])

export const dishes = pgTable('dishes', {
  id: text().primaryKey(),
  restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
  name: text().notNull(),
  vegType: text('veg_type').notNull(),
  jainFriendly: boolean('jain_friendly').notNull(),
  spiceLevel: integer('spice_level').notNull(),
  allergens: text().array().notNull(),
  pricePaise: integer('price_paise').notNull(),
  prepMinutes: integer('prep_minutes').notNull(),
  rating: doublePrecision().notNull(),
}, table => [index('dishes_restaurant_idx').on(table.restaurantId)])

export const carts = pgTable('carts', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  version: integer().notNull(),
  lines: jsonb().$type<CartLine[]>().notNull(),
  constraints: jsonb().$type<Constraints>().notNull(),
})

export const groupInvites = pgTable('group_invites', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  digest: text().notNull().unique(),
  restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
  profileRevision: integer('profile_revision').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})

export const previews = pgTable('order_previews', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  version: integer().notNull(),
  profileRevision: integer('profile_revision').notNull(),
  snapshot: jsonb().$type<Quote>().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  challenge: uuid(),
  active: boolean().notNull().default(true),
}, table => [index('order_previews_user_idx').on(table.userId)])

export const editReceipts = pgTable('cart_edit_receipts', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  requestId: text('request_id').notNull(),
  input: jsonb().$type<CartEdit>().notNull(),
  result: jsonb().$type<EditReceipt>().notNull(),
}, table => [unique('cart_edit_receipts_owner_key').on(table.userId, table.requestId)])

export const budgetApprovals = pgTable('cart_budget_approvals', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  version: integer().notNull(),
  profileRevision: integer('profile_revision').notNull(),
  input: jsonb().$type<Omit<CartEdit, 'budgetChallenge' | 'requestId'>>().notNull(),
  totalPaise: integer('total_paise').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, table => [index('cart_budget_approvals_user_idx').on(table.userId)])

export const orders = pgTable('orders', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  previewId: uuid('preview_id').notNull().references(() => previews.id),
  address: text(),
  snapshot: jsonb().$type<Quote & { schedule?: { preparation: number; dispatch: number; delivery: number } }>().notNull(),
  placedAt: timestamp('placed_at', { withTimezone: true }).notNull(),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
}, table => [index('orders_user_idx').on(table.userId), unique('orders_preview_unique').on(table.previewId)])

export type PendingApproval = ChatApproval & {
  confirmation?: string
  challenge?: string
  edit?: Record<string, unknown>
}

export type PendingVariant = {
  kind: 'variant'
  expiresAt: string
  cartVersion: number
  quantity: number
  constraints: Record<string, unknown>
  options: { variant: string; dishId: string; name: string; pricePaise: number; etaMinutes?: number }[]
}

export type PendingTurn = PendingApproval | PendingVariant | { kind: 'cart_review'; expiresAt: string }

export const conversations = pgTable('genie_conversations', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  messages: jsonb().$type<ChatMessage[]>().notNull(),
  pending: jsonb().$type<PendingTurn>(),
})
