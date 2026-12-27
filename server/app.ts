import express from 'express'
import cookieParser from 'cookie-parser'
import { rateLimit } from 'express-rate-limit'
import { hash, verify } from '@node-rs/argon2'
import { createHash, randomBytes } from 'node:crypto'
import { and, desc, eq, gt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { addressCityMismatch, addressProfileSchema, passwordMaxLength, profileSchema, signupPasswordMinLength } from '../shared/profile'
import type { Database } from './db'
import { conversations, credentials, orders, users } from './schema'
import { CommerceError, createCommerce } from './commerce'
import { editSchema, searchSchema } from '../shared/commerce'
import { serveMcp } from './mcp'
import { chatInput } from '../shared/chat'
import { createGenie } from './genie'
import { configuredPlanner } from './chat-model'

const loginSchema = z.object({
  email: z.string().email().max(254).transform(email => email.toLowerCase()),
  password: z.string().min(1).max(passwordMaxLength),
})
const signupSchema = loginSchema.extend({ password: loginSchema.shape.password.min(signupPasswordMinLength) }).merge(addressProfileSchema)
const digestToken = (token: string) => createHash('sha256').update(token).digest('hex')
const serializeProfile = ({ address, city, diet, allergens, budgetPaise, deliveryPoint }: typeof users.$inferSelect) =>
  ({ address, city, diet, allergens, budget: budgetPaise / 100, ...(deliveryPoint ? { deliveryPoint } : {}) })
const invalidLogin = { error: 'Email or password was incorrect.' }
const assistantLabel = 'Assistant connection'
const assistantLifetimeMs = 86400_000

export function createApp(db: Database, production = false, trustProxy = false, clock?: () => Date, planner = configuredPlanner()) {
  const app = express()
  if (trustProxy) app.set('trust proxy', 1)
  const cookieName = production ? '__Host-twiggy' : 'twiggy'
  const cookieFlags = { httpOnly: true, secure: production, sameSite: 'strict' as const, path: '/' }
  app.disable('x-powered-by')
  app.use('/api', express.json({ limit: '16kb' }), cookieParser(), (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('Sec-Fetch-Site') === 'cross-site') {
      res.status(403).json({ error: 'Cross-site request rejected.' })
      return
    }
    next()
  })
  const authLimit = rateLimit({ limit: 20, windowMs: 15 * 60_000, standardHeaders: 'draft-8' })
  const evalLimit = rateLimit({ limit: 240, windowMs: 60_000, standardHeaders: 'draft-8' })
  const chatLimit = rateLimit({ limit: 40, windowMs: 60_000, standardHeaders: 'draft-8' })
  const assistantLimit = rateLimit({ limit: 10, windowMs: 60_000, standardHeaders: 'draft-8' })
  const groupLimit = rateLimit({ limit: 45, windowMs: 60_000, standardHeaders: 'draft-8' })
  const dummyHash = hash(randomBytes(32))

  async function issue(userId: string, kind: 'session' | 'bearer', label: string, duration: number, store: Pick<Database, 'insert'> = db) {
    const token = randomBytes(32).toString('base64url')
    await store.insert(credentials).values({
      digest: digestToken(token), userId, kind, label, expiresAt: new Date(Date.now() + duration),
    })
    return token
  }

  async function authenticate(req: express.Request, kind: 'session' | 'bearer') {
    const token = kind === 'session' ? req.cookies[cookieName] :
      /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(req.get('Authorization') ?? '')?.[1]
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return
    const [result] = await db.select({ user: users, credential: credentials }).from(credentials)
      .innerJoin(users, eq(users.id, credentials.userId))
      .where(and(eq(credentials.digest, digestToken(token)), eq(credentials.kind, kind),
        gt(credentials.expiresAt, new Date())))
    return result
  }

  app.get('/api/health', async (_req, res) => {
    await db.execute(sql`select 1`)
    res.json({ status: 'ok' })
  })
  app.post('/api/auth/signup', authLimit, async (req, res) => {
    const input = signupSchema.safeParse(req.body)
    if (!input.success) return res.status(400).json({
      error: `Enter a valid email, a password with at least ${signupPasswordMinLength} characters, and a delivery profile.`,
    })
    const mismatch = addressCityMismatch(input.data.address, input.data.city)
    if (mismatch) return res.status(400).json({ error: mismatch })
    const { password, budget, ...fields } = input.data
    const [user] = await db.insert(users).values({
      ...fields, budgetPaise: Math.round(budget * 100), passwordHash: await hash(password),
    }).onConflictDoNothing({ target: users.email }).returning()
    if (!user) return res.status(409).json({ error: 'An account already uses this email.' })
    const maxAge = 7 * 86400_000
    res.cookie(cookieName, await issue(user.id, 'session', 'Browser', maxAge), { ...cookieFlags, maxAge })
    return res.status(201).json(serializeProfile(user))
  })
  app.post('/api/auth/login', authLimit, async (req, res) => {
    const input = loginSchema.safeParse(req.body)
    if (!input.success) return res.status(401).json(invalidLogin)
    const [user] = await db.select().from(users).where(eq(users.email, input.data.email))
    const matches = await verify(user?.passwordHash ?? await dummyHash, input.data.password)
    if (!user?.passwordHash || !matches) return res.status(401).json(invalidLogin)
    const maxAge = 7 * 86400_000
    res.cookie(cookieName, await issue(user.id, 'session', 'Browser', maxAge), { ...cookieFlags, maxAge })
    return res.json(serializeProfile(user))
  })
  app.post('/api/auth/logout', async (req, res) => {
    const session = await authenticate(req, 'session')
    if (session) await db.delete(credentials).where(eq(credentials.digest, session.credential.digest))
    res.clearCookie(cookieName, cookieFlags).sendStatus(204)
  })
  app.post('/api/eval/token', evalLimit, async (req, res) => {
    const input = profileSchema.safeParse(req.body)
    if (!input.success) return res.status(400).json({ error: 'Enter a valid diet, allergens, city and budget.' })
    const { budget, ...fields } = input.data
    const [user] = await db.insert(users).values({ ...fields, budgetPaise: Math.round(budget * 100) }).returning()
    return res.json({ token: await issue(user.id, 'bearer', 'Evaluation', 86400_000) })
  })
  const assistantCredential = (userId: string) => and(eq(credentials.userId, userId), eq(credentials.kind, 'bearer'), eq(credentials.label, assistantLabel))
  app.get('/api/assistant/connection', async (req, res) => {
    const session = await authenticate(req, 'session')
    if (!session) return res.status(401).json({ error: 'Sign in to connect an assistant.' })
    const [active] = await db.select({ expiresAt: credentials.expiresAt }).from(credentials)
      .where(and(assistantCredential(session.user.id), gt(credentials.expiresAt, new Date())))
    return res.json({ expiresAt: active?.expiresAt ?? null })
  })
  app.post('/api/assistant/connection', assistantLimit, async (req, res) => {
    const session = await authenticate(req, 'session')
    if (!session) return res.status(401).json({ error: 'Sign in to connect an assistant.' })
    const { id } = session.user
    const connection = await db.transaction(async tx => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, id)).for('update')
      await tx.delete(credentials).where(assistantCredential(id))
      const token = await issue(id, 'bearer', assistantLabel, assistantLifetimeMs, tx)
      const [active] = await tx.select({ expiresAt: credentials.expiresAt }).from(credentials).where(assistantCredential(id))
      return { token, expiresAt: active.expiresAt }
    })
    return res.status(201).json(connection)
  })
  app.delete('/api/assistant/connection', assistantLimit, async (req, res) => {
    const session = await authenticate(req, 'session')
    if (!session) return res.status(401).json({ error: 'Sign in to disconnect your assistant.' })
    const { id } = session.user
    await db.transaction(async tx => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, id)).for('update')
      await tx.delete(credentials).where(assistantCredential(id))
    })
    return res.sendStatus(204)
  })
  app.get('/api/profile', async (req, res) => {
    const actor = await authenticate(req, req.get('Authorization') ? 'bearer' : 'session')
    if (!actor) return res.status(401).json({ error: 'Sign in to access your profile.' })
    return res.json(serializeProfile(actor.user))
  })
  app.put('/api/profile', async (req, res) => {
    const actor = await authenticate(req, 'session')
    if (!actor) return res.status(401).json({ error: 'Sign in to edit your profile.' })
    const input = addressProfileSchema.safeParse(req.body)
    if (!input.success) return res.status(400).json({ error: 'Enter a valid delivery profile.' })
    const mismatch = addressCityMismatch(input.data.address, input.data.city)
    if (mismatch) return res.status(400).json({ error: mismatch })
    const { budget, deliveryPoint, ...fields } = input.data
    const user = await genie.updateProfile(actor.user.id, () => db.transaction(async tx => {
      const [previous] = await tx.select({ city: users.city }).from(users).where(eq(users.id, actor.user.id)).for('update')
      const [updated] = await tx.update(users).set({
        ...fields, budgetPaise: Math.round(budget * 100), profileRevision: sql`${users.profileRevision} + 1`,
        deliveryPoint: deliveryPoint === undefined ? sql`case when ${users.city} = ${fields.city}
          and ${users.address} = ${fields.address} then ${users.deliveryPoint} else null end` : deliveryPoint,
      }).where(eq(users.id, actor.user.id)).returning()
      if (previous.city !== updated.city) await tx.delete(conversations).where(eq(conversations.userId, updated.id))
      return updated
    }))
    return res.json(serializeProfile(user))
  })
  const commerce = createCommerce(db, clock)
  const genie = createGenie(db, commerce, planner, clock)
  app.all('/mcp', express.json({ limit: '16kb' }), async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const rpcError = (status: number, message: string) =>
      res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null })
    if (req.get('Origin')) return rpcError(403, 'Browser-origin requests are not enabled for this server.')
    const bearer = await authenticate(req, 'bearer')
    if (!bearer) {
      res.set('WWW-Authenticate', 'Bearer realm="twiggy"')
      return rpcError(401, 'A valid Twiggy bearer token is required.')
    }
    if (req.method !== 'POST') {
      res.set('Allow', 'POST')
      return rpcError(405, 'This stateless endpoint accepts POST requests.')
    }
    await serveMcp(req, res, commerce, bearer.user)
  })
  const actor = async (req: express.Request) => {
    const session = await authenticate(req, 'session')
    if (!req.get('Authorization') && session) return session.user
    const bearer = await authenticate(req, 'bearer')
    if (bearer && (!session || session.user.id === bearer.user.id)) return bearer.user
    throw new CommerceError(401, 'UNAUTHENTICATED', 'A valid session or bearer token is required.')
  }
  const uuid = z.string().uuid()
  app.get('/api/group/invite', groupLimit, async (req, res) => {
    const session = await authenticate(req, 'session')
    if (!session) return res.status(401).json({ error: 'Sign in to view a group invitation.' })
    return res.json(await commerce.groupStatus(session.user.id))
  })
  app.post('/api/group/invite', groupLimit, async (req, res) => {
    const session = await authenticate(req, 'session')
    if (!session) return res.status(401).json({ error: 'Sign in to invite friends.' })
    const { restaurantId } = z.strictObject({ restaurantId: z.string().regex(/^R\d{3}$/).optional() }).parse(req.body ?? {})
    const token = randomBytes(32).toString('base64url')
    const info = await commerce.openGroup(session.user.id, digestToken(token), restaurantId)
    return res.status(201).json({ ...info, token })
  })
  app.delete('/api/group/invite', groupLimit, async (req, res) => {
    const session = await authenticate(req, 'session')
    if (!session) return res.status(401).json({ error: 'Sign in to close a group invitation.' })
    await commerce.closeGroup(session.user.id)
    return res.sendStatus(204)
  })
  async function guestInvite(req: express.Request) {
    const token = /^Group ([A-Za-z0-9_-]{43})$/.exec(req.get('Authorization') ?? '')?.[1]
    if (!token) throw new CommerceError(404, 'INVITE_CLOSED', 'Open a valid group invitation to continue.')
    const digest = digestToken(token)
    return { digest, owner: await commerce.groupOwner(digest) }
  }
  app.get('/api/group/menu', groupLimit, async (req, res) => {
    const { digest, owner } = await guestInvite(req)
    res.json(await commerce.groupMenu(owner, digest))
  })
  app.post('/api/group/items', groupLimit, async (req, res) => {
    const { digest, owner } = await guestInvite(req)
    const { dishId, requestId } = z.strictObject({ dishId: z.string().regex(/^D\d{4}$/), requestId: uuid }).parse(req.body)
    try {
      await commerce.editCart(owner, editSchema.parse({ dishId, requestId: `group:${digest.slice(0, 12)}:${requestId}` }), digest)
    } catch (error) {
      if (error instanceof CommerceError && error.code === 'BUDGET_EXCEEDED') {
        throw new CommerceError(409, error.code, 'That addition exceeds the host’s current order budget.')
      }
      throw error
    }
    res.sendStatus(204)
  })
  app.get('/api/chat', async (req, res) => {
    const user = await actor(req)
    const [latest] = await db.select({ id: orders.id }).from(orders).where(eq(orders.userId, user.id))
      .orderBy(desc(orders.placedAt), desc(orders.id)).limit(1)
    const summary = latest ? await commerce.track(user.id, latest.id) : null
    res.json({ ...await genie.snapshot(user.id, user.city), order: summary && {
      orderId: summary.orderId, status: summary.status, totalPaise: summary.totalPaise,
      lines: summary.lines, placedAt: summary.history[0]?.at,
    } })
  })
  app.delete('/api/chat', chatLimit, async (req, res) => {
    await genie.reset((await actor(req)).id)
    res.status(204).end()
  })
  app.post('/api/chat', chatLimit, async (req, res) => {
    const user = await actor(req)
    const input = chatInput.parse(req.body)
    const existing = req.get('Authorization')?.slice(7)
    const token = existing ?? await issue(user.id, 'bearer', 'Genie turn', 120000)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 60000)
    res.once('close', () => controller.abort())
    res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' })
    try {
      // Connect only to our own listener. User input cannot select a host.
      await genie.turn(user.id, token, new URL(`http://127.0.0.1:${req.socket.localPort}/mcp`), input,
        event => { if (!res.destroyed) res.write(JSON.stringify(event) + '\n') }, controller.signal)
    } catch (error) {
      const message = error instanceof CommerceError ? error.message : 'Genie could not finish this reply. Check the cart, then try again.'
      if (!res.destroyed) res.write(JSON.stringify({ type: 'error', text: message }) + '\n')
    } finally {
      clearTimeout(timer)
      res.end()
      if (!existing) await db.delete(credentials).where(eq(credentials.digest, digestToken(token)))
    }
  })
  app.get('/api/restaurants', async (req, res) => {
    const user = await actor(req)
    const filters: Record<string, unknown> = { ...req.query }
    for (const key of ['maxTotal', 'maxEta', 'minRating', 'minSpice', 'limit', 'offset']) {
      const value = req.query[key]
      if (typeof value === 'string' && value.trim()) filters[key] = Number(value)
    }
    if (typeof filters.excludeAllergens === 'string') filters.excludeAllergens = filters.excludeAllergens.split(',')
    if (filters.strictBudget === 'true' || filters.strictBudget === 'false') filters.strictBudget = filters.strictBudget === 'true'
    res.json(await commerce.search(user, searchSchema.strict().parse(filters)))
  })
  app.get('/api/restaurants/:restaurantId/menu', async (req, res) => {
    const user = await actor(req)
    res.json(await commerce.menu(user, z.string().regex(/^R\d{3}$/).parse(req.params.restaurantId)))
  })
  app.get('/api/cart', async (req, res) => {
    res.json(await commerce.viewCart((await actor(req)).id))
  })
  app.delete('/api/cart', async (req, res) => {
    const user = await actor(req)
    const { expectedVersion } = z.strictObject({ expectedVersion: z.number().int().nonnegative() }).parse(req.body)
    res.json(await genie.updateCart(user.id, () => commerce.clearCart(user.id, expectedVersion)))
  })
  app.post('/api/cart/items', async (req, res) => {
    const user = await actor(req)
    res.json(await commerce.editCart(user.id, editSchema.parse(req.body)))
  })
  app.delete('/api/cart/items/:dishId', async (req, res) => {
    const user = await actor(req)
    const { expectedVersion } = z.strictObject({ expectedVersion: z.number().int().nonnegative() }).parse(req.body)
    const edit = editSchema.parse({ dishId: req.params.dishId, operation: 'remove', expectedVersion })
    res.json(await genie.updateCart(user.id, async () => {
      await commerce.editCart(user.id, edit)
      return commerce.viewCart(user.id)
    }))
  })
  app.post('/api/orders/preview', async (req, res) => {
    const user = await actor(req)
    const input = z.object({ expectedVersion: z.number().int().nonnegative().optional() }).strict().parse(req.body ?? {})
    res.json(await commerce.preview(user.id, input.expectedVersion))
  })
  app.post('/api/orders', async (req, res) => {
    const user = await actor(req)
    const input = z.object({ confirmationId: uuid, secondConfirmationChallenge: uuid.optional() }).strict().parse(req.body)
    const result = await commerce.place(user.id, input.confirmationId, input.secondConfirmationChallenge)
    res.status('code' in result ? 409 : 201).json(result)
  })
  app.get('/api/orders', async (req, res) => {
    const user = await actor(req)
    const offset = z.coerce.number().int().min(0).max(100000).parse(req.query.offset ?? 0)
    res.json(await commerce.orderHistory(user.id, offset))
  })
  app.get('/api/orders/:orderId', async (req, res) => {
    res.json(await commerce.track((await actor(req)).id, uuid.parse(req.params.orderId)))
  })
  app.get('/api/orders/:orderId/events', async (req, res) => {
    const user = await actor(req)
    const orderId = uuid.parse(req.params.orderId)
    const initial = await commerce.track(user.id, orderId)
    if (res.destroyed) return
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders()
    let lastStatus: string | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    res.once('close', () => clearTimeout(timer))
    const publish = (order: typeof initial) => {
      if (res.destroyed) return
      if (order.status !== lastStatus) {
        const { orderId, status, totalPaise } = order
        res.write(`event: order\ndata: ${JSON.stringify({ orderId, status, totalPaise })}\n\n`)
        lastStatus = status
      } else {
        res.write(': waiting\n\n')
      }
      if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
        res.end()
        return
      }
      timer = setTimeout(() => {
        void commerce.track(user.id, orderId).then(publish).catch(() => res.end())
      }, 1000)
    }
    publish(initial)
  })
  app.post('/api/orders/:orderId/cancel', async (req, res) => {
    res.json(await commerce.cancel((await actor(req)).id, uuid.parse(req.params.orderId)))
  })
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'API route unavailable.' }) })
  const handleError: express.ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error)
    if (error instanceof CommerceError) {
      res.status(error.status).json({ code: error.code, error: error.message, ...error.details })
      return
    }
    if (error instanceof z.ZodError) {
      res.status(400).json({ code: 'INVALID_INPUT', error: 'Invalid request input.', fields: error.issues.map(issue => issue.path.join('.')) })
      return
    }
    const status = error.status === 400 || error.status === 413 ? error.status : 500
    if (status === 500) console.error('API error', error.code ?? error.name)
    res.status(status).json({ error: status === 500 ? 'Something went wrong.' : 'Invalid request body.' })
  }
  app.use(handleError)
  return app
}
