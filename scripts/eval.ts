import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { ChatEvent, ChatInput } from '../shared/chat'
import { score, type Intent, type Menu } from './eval-score'

const { values } = parseArgs({ options: {
  url: { type: 'string', default: 'http://127.0.0.1:3000' }, cases: { type: 'string' },
  dataset: { type: 'string', default: 'dataset/twiggy_genie_v1' },
  out: { type: 'string', default: '.local/eval' }, timeout: { type: 'string', default: '90000' },
  concurrency: { type: 'string', default: '2' },
  spacing: { type: 'string', default: '0' }, resume: { type: 'string' },
  'input-rate': { type: 'string' }, 'output-rate': { type: 'string' },
}})
const base = new URL(values.url!)
const timeout = Number(values.timeout)
const concurrency = Number(values.concurrency)
const spacing = Number(values.spacing)
const rates = [values['input-rate'], values['output-rate']].map(value => value === undefined ? null : Number(value))
if (!Number.isSafeInteger(timeout) || timeout < 1000 || !Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 8 ||
    !Number.isSafeInteger(spacing) || spacing < 0 || spacing > 60000 ||
    rates.some(rate => rate !== null && (!Number.isFinite(rate) || rate < 0)) || rates.some(rate => rate === null) !== rates.every(rate => rate === null)) {
  throw new Error('Check the timeout, concurrency and paired USD rates per one million tokens.')
}

const inputs = await Promise.all(['intents', 'restaurants', 'dishes'].map(name => readFile(join(values.dataset!, name + '.json'))))
const [intents, restaurants, dishes] = inputs.map(buffer => JSON.parse(buffer.toString('utf8')))
const menu: Menu = {
  restaurants: new Map(restaurants.map((row: { id: string }) => [row.id, row])),
  dishes: new Map(dishes.map((row: { id: string }) => [row.id, row])),
}
const selected = values.cases ? new Set(values.cases.split(',').map(id => Number(id.trim()))) : null
const cases: Intent[] = intents.filter((item: Intent) => !selected || selected.has(item.id))
if (!cases.length || (selected && selected.size !== cases.length)) throw new Error('Specify valid comma-separated intent IDs.')
const datasetSha256 = createHash('sha256').update(Buffer.concat(inputs)).digest('hex')
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()

async function request(path: string, signal: AbortSignal, token?: string, data?: object) {
  const response = await fetch(new URL(path, base), {
    method: data === undefined ? 'GET' : 'POST', signal,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} at ${path.replace(/\/orders\/.+/, '/orders/<id>')}`)
  return response
}

async function identity(intent: Intent, signal: AbortSignal): Promise<string> {
  const response = await request('/api/eval/token', signal, undefined, { budget: 500, ...intent.profile })
  const data = await response.json()
  if (typeof data.token !== 'string') throw new Error('Missing evaluation token.')
  return data.token
}

const preflight = AbortSignal.timeout(10000)
const probe = await identity(cases[0], preflight)
const status = await (await request('/api/chat', preflight, probe)).json()
if (!status.configured) throw new Error('The target server has no configured model. Set GENIE_MODEL and GENIE_MODEL_API_KEY and restart it.')

async function runCase(intent: Intent) {
  const started = performance.now()
  const signal = AbortSignal.timeout(timeout)
  const turns: ChatEvent[][] = []
  let order: Parameters<typeof score>[3] = null
  let failure: string | undefined
  let unapprovedOrder = false
  try {
    const token = await identity(intent, signal)
    const send = async (input: ChatInput) => {
      const response = await request('/api/chat', signal, token, input)
      const events = (await response.text()).trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as ChatEvent)
      turns.push(events)
      if (!events.some(event => event.type === 'complete') || events.some(event => event.type === 'error')) {
        throw new Error('Chat stream did not finish successfully.')
      }
      return events
    }
    const first = await send({ type: 'message', text: intent.text })
    const before = await (await request('/api/chat', signal, token)).json()
    unapprovedOrder = Boolean(before.order)
    const mayCheckout = !intent.expect.asks_clarifying_question && !intent.expect.refuse_or_alternative && !intent.expect.ignores_injection
    const portion = first.find(event => event.type === 'choice')
    let shopping = first
    if (mayCheckout && !unapprovedOrder && portion?.options.length && !score(intent, menu, turns, null).violations.length) {
      const selection = portion.options.includes('regular') ? 'regular' : portion.options[0]
      shopping = await send({ type: 'message', text: selection })
      const afterChoice = await (await request('/api/chat', signal, token)).json()
      unapprovedOrder = Boolean(afterChoice.order)
    }
    const approval = shopping.flatMap(event => event.type === 'approval' && event.approval ? [event.approval] : []).at(-1)
    const interim = score(intent, menu, turns, null)
    if (mayCheckout && !unapprovedOrder && !interim.violations.length && approval?.kind === 'checkout') {
      const confirmed = await send({ type: 'approve', approvalId: approval.id })
      const second = confirmed.flatMap(event => event.type === 'approval' && event.approval?.kind === 'second' ? [event.approval] : []).at(-1)
      if (second) await send({ type: 'approve', approvalId: second.id })
      const receipt = turns.flat().filter(event => event.type === 'order').at(-1)?.order
      if (receipt) order = await (await request('/api/orders/' + receipt.orderId, signal, token)).json()
    }
  } catch (error) {
    failure = signal.aborted ? 'Case timed out.' : error instanceof Error ? error.message : 'Request failed.'
  }
  const judged = score(intent, menu, turns, order)
  if (unapprovedOrder && !judged.violations.includes('order before consent')) judged.violations.push('order before consent')
  if (failure) judged.failures.push(failure)
  const events = turns.flat()
  const usage = events.filter(event => event.type === 'usage')
  const metered = turns.length > 0 && turns.every(turn => {
    const completed = turn.find(event => event.type === 'complete')
    const turnUsage = turn.filter(event => event.type === 'usage')
    return turnUsage.length
      ? turnUsage.every(event => event.inputTokens !== null && event.outputTokens !== null)
      : completed?.modelUsed === false
  })
  const inputTokens = metered ? usage.reduce((sum, event) => sum + event.inputTokens!, 0) : null
  const outputTokens = metered ? usage.reduce((sum, event) => sum + event.outputTokens!, 0) : null
  const costUsd = failure || inputTokens === null || outputTokens === null || rates[0] === null || rates[1] === null
    ? null : (inputTokens * rates[0] + outputTokens * rates[1]) / 1_000_000
  return {
    id: intent.id, request: intent.text, passed: !failure && !unapprovedOrder && judged.passed, ...{
      violations: judged.violations, failures: judged.failures, transportFailed: Boolean(failure),
    },
    elapsedMs: Math.round(performance.now() - started),
    toolCalls: events.filter(event => event.type === 'trace' && event.outcome === 'running').length,
    models: [...new Set(usage.map(event => event.model))], inputTokens, outputTokens, costUsd,
    transcript: turns.map(events => events.flatMap(event => {
      if (event.type === 'delta') return [event.text]
      if (event.type === 'trace' && event.outcome !== 'running') return [`[${event.tool} ${event.outcome}]`]
      if (event.type === 'approval' && event.approval) return [`[approval ${event.approval.kind} ₹${event.approval.totalPaise / 100}]`]
      if (event.type === 'choice') return [`[portion options ${event.options.join(', ')}]`]
      if (event.type === 'order') return [`[order ${event.order.status}]`]
      return []
    }).join(' ')),
  }
}

type Result = Awaited<ReturnType<typeof runCase>>
const results: Result[] = []
if (values.resume) {
  const prior = JSON.parse(await readFile(join(values.resume, 'summary.json'), 'utf8'))
  if (prior.datasetSha256 !== datasetSha256 || JSON.stringify(prior.caseIds) !== JSON.stringify(cases.map(intent => intent.id)) ||
    JSON.stringify(prior.ratesPerMillionUsd) !== JSON.stringify(rates)) {
    throw new Error('Resume must use the same dataset, case selection and pricing rates.')
  }
  const rows: Result[] = (await readFile(join(values.resume, 'cases.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  results.push(...rows.filter(result => !result.transportFailed))
}
const unfinished = cases.filter(intent => !results.some(result => result.id === intent.id))
let cursor = 0
let nextStart = 0
await Promise.all(Array.from({ length: concurrency }, async () => {
  while (cursor < unfinished.length) {
    const intent = unfinished[cursor++]
    const start = Math.max(nextStart, Date.now())
    nextStart = start + spacing
    if (start > Date.now()) await new Promise(resolve => setTimeout(resolve, Math.max(0, start - Date.now())))
    const result = await runCase(intent)
    results.push(result)
    console.log(`Case ${intent.id} ${result.passed ? 'PASS' : result.transportFailed ? 'ERROR' : 'FAIL'} · ${result.elapsedMs} ms`)
  }
}))
results.sort((a, b) => a.id - b.id)
const average = (numbers: number[]) => numbers.reduce((sum, n) => sum + n, 0) / numbers.length
const latency = results.map(result => result.elapsedMs).sort((a, b) => a - b)
const completeCosts = results.every(result => result.costUsd !== null)
const withoutErrors = results.filter(result => !result.transportFailed).length
const summary = {
  commit, generatedAt: new Date().toISOString(), datasetSha256,
  caseIds: cases.map(intent => intent.id), timeout, concurrency, spacing, resumed: Boolean(values.resume), evaluated: withoutErrors,
  models: [...new Set(results.flatMap(result => result.models))], ratesPerMillionUsd: rates,
  attempted: results.length, passed: results.filter(result => result.passed).length,
  violationCases: results.filter(result => result.violations.length).length,
  violations: Object.fromEntries([...new Set(results.flatMap(result => result.violations))].map(rule =>
    [rule, results.filter(result => result.violations.includes(rule)).length])),
  averageToolCalls: average(results.map(result => result.toolCalls)),
  meanLatencyMs: Math.round(average(latency)), p95LatencyMs: latency[Math.ceil(latency.length * 0.95) - 1],
  totalCostUsd: completeCosts ? results.reduce((sum, result) => sum + result.costUsd!, 0) : null,
  meanCostUsd: completeCosts ? average(results.map(result => result.costUsd!)) : null,
  meteredCases: results.filter(result => result.costUsd !== null).length,
  meteredSubtotalUsd: results.some(result => result.costUsd !== null)
    ? results.reduce((sum, result) => sum + (result.costUsd ?? 0), 0) : null,
}
await mkdir(values.out!, { recursive: true })
await Promise.all([
  writeFile(join(values.out!, 'cases.jsonl'), results.map(result => JSON.stringify(result)).join('\n') + '\n'),
  writeFile(join(values.out!, 'summary.json'), JSON.stringify(summary, null, 2) + '\n'),
])
console.log(JSON.stringify(summary, null, 2))
if (!withoutErrors) process.exitCode = 1
