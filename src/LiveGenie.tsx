import { ArrowUp, Check, Clock, ReceiptText, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ChatApproval, ChatCart, ChatEvent, ChatInput, ChatMessage } from '../shared/chat'
import { samplePrompt, Welcome } from './Welcome'
import { formatRupees as money, Receipt } from './Receipt'

type ToolTrace = Extract<ChatEvent, { type: 'trace' }>
type Tracked = Extract<ChatEvent, { type: 'order' }>['order']
const deliverySteps = [
  ['PLACED', 'Placed'],
  ['ACCEPTED', 'Accepted'],
  ['PREPARING', 'Preparing'],
  ['OUT_FOR_DELIVERY', 'On the way'],
  ['DELIVERED', 'Delivered'],
] as const

async function consumeStream(response: Response, consume: (event: ChatEvent) => void) {
  if (!response.ok || !response.body) throw new Error('Chat is unavailable. Sign in and try again.')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      pending += value
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) if (line) consume(JSON.parse(line))
    }
    if (pending.trim()) consume(JSON.parse(pending))
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function LiveGenie({ signedIn, onSignIn }: { signedIn: boolean; onSignIn: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [cart, setCart] = useState<ChatCart | null>(null)
  const [approval, setApproval] = useState<ChatApproval | null>(null)
  const [order, setOrder] = useState<Tracked | null>(null)
  const [trace, setTrace] = useState<ToolTrace[]>([])
  const [draft, setDraft] = useState('')
  const [streaming, setStreaming] = useState('')
  const [busy, setBusy] = useState(false)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [sheetOpen, setSheetOpen] = useState(false)
  const sheet = useRef<HTMLDialogElement>(null)
  const currentRequest = useRef<AbortController | null>(null)
  const active = useRef(false)

  useEffect(() => {
    if (!signedIn) return
    let mounted = true
    void fetch('/api/chat').then(async response => {
      if (!response.ok) throw new Error('Could not load the conversation.')
      const snapshot = await response.json()
      if (!mounted) return
      setMessages(snapshot.messages)
      setApproval(snapshot.approval)
      setConfigured(snapshot.configured)
      setOrder(snapshot.order ?? null)
    }).catch(() => { if (mounted) setError('Could not load live chat.') })
    const refreshCart = () => {
      if (active.current) return
      void fetch('/api/cart').then(async response => {
        if (!response.ok) return
        const snapshot: ChatCart = await response.json()
        if (mounted && !active.current) setCart(old => !old || snapshot.version >= old.version ? snapshot : old)
      }).catch(() => {})
    }
    refreshCart()
    const timer = window.setInterval(refreshCart, 4000)
    return () => { mounted = false; window.clearInterval(timer); currentRequest.current?.abort() }
  }, [signedIn])

  const orderId = order?.orderId
  const terminal = order?.status === 'DELIVERED' || order?.status === 'CANCELLED'
  useEffect(() => {
    if (!orderId || terminal) return
    const source = new EventSource('/api/orders/' + orderId + '/events')
    source.addEventListener('order', (event: MessageEvent<string>) => {
      const current: Tracked = JSON.parse(event.data)
      setOrder(previous => previous?.orderId === current.orderId ? { ...previous, ...current } : previous)
      if (current.status === 'DELIVERED' || current.status === 'CANCELLED') source.close()
    })
    return () => source.close()
  }, [orderId, terminal])

  useEffect(() => {
    if (sheetOpen && !sheet.current?.open) sheet.current?.showModal()
    else if (!sheetOpen && sheet.current?.open) sheet.current.close()
  }, [sheetOpen])

  async function submit(input: ChatInput) {
    if (active.current || !configured) return
    const controller = new AbortController()
    currentRequest.current = controller
    active.current = true
    setBusy(true)
    setError('')
    setStreaming('')
    setApproval(null)
    setTrace([])
    setDraft('')
    setMessages(previous => [...previous, { role: 'user', text: input.type === 'message' ? input.text : 'Yes, confirm.' }])
    try {
      const response = await fetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: controller.signal,
      })
      let finished = false
      await consumeStream(response, event => {
        if (event.type === 'delta') setStreaming(previous => previous + event.text)
        if (event.type === 'trace') setTrace(previous => [...previous, event])
        if (event.type === 'cart') setCart(event.cart)
        if (event.type === 'approval') setApproval(event.approval)
        if (event.type === 'order') setOrder(event.order)
        if (event.type === 'error') { finished = true; setError(event.text) }
        if (event.type === 'complete') {
          finished = true
          setMessages(event.messages)
          setStreaming('')
          setError('')
        }
      })
      if (!finished) throw new Error('The chat stream closed before the reply finished.')
    } catch {
      if (!controller.signal.aborted) setError('Connection interrupted. Check the current cart before retrying.')
    } finally {
      currentRequest.current = null
      active.current = false
      setBusy(false)
    }
  }

  const receipt = order && !cart?.lines.length ? order : null
  const slip = receipt ? <Receipt key={receipt.orderId} {...receipt} /> : <>
    <div className="slip-header"><ReceiptText size={19} /><h2>Your order slip</h2></div>
    {cart?.quote?.lines.map(line => <div key={line.dishId} className="slip-line"><span>{line.quantity} × {line.name}</span><b>{money(line.quantity * line.unitPricePaise)}</b></div>)}
    {!cart?.lines.length && <p className="slip-empty">Your picks will show up here.</p>}
    {cart?.blocker && <p className="notice">{cart.blocker.message}</p>}
    {!!cart?.quote?.etaMinutes && <p className="muted"><Clock size={14} /> About {cart.quote.etaMinutes} min</p>}
    <div className="receipt-total"><span>Total</span><strong>{money(cart?.quote?.totalPaise ?? 0)}</strong></div>
  </>
  if (!signedIn) return <main className="live-login"><h1>Order with Genie</h1><p>Sign in to use your delivery preferences and live cart.</p><button className="primary" onClick={onSignIn}>Sign in to order</button></main>

  return <main className="layout">
    <section className="conversation" aria-label="Genie live chat">
      {messages.length === 0 && <Welcome disabled={!configured} onTry={() => setDraft(samplePrompt)} />}
      {configured === false && <p className="notice">Live chat needs a model configured on the server. You can still try the demo.</p>}
      <div className="thread live-thread">
        {messages.map((message, index) => <p key={index} className={message.role === 'user' ? 'user-message' : 'match'}>{message.text}</p>)}
        {streaming && <p className="match">{streaming}</p>}
        {trace.length > 0 && <details className="trace"><summary>Tool activity · {trace.filter(item => item.outcome !== 'running').length} calls</summary>
          {trace.map((item, index) => <p key={index}>{item.tool} · {item.outcome}{item.elapsedMs === undefined ? '' : ` · ${item.elapsedMs} ms`}</p>)}
        </details>}
        <div role="status">{busy && !streaming ? 'Genie is working…' : ''}</div>
        {approval && <section className="approval">
          <h2>{approval.kind === 'budget' ? 'Approve a budget change' : approval.kind === 'second' ? 'Confirm high-value order' : 'Review your order'}</h2>
          {approval.quote?.lines.map(line => <p key={line.dishId}>{line.quantity} × {line.name} · {money(line.quantity * line.unitPricePaise)}</p>)}
          {approval.quote && <p>Estimated delivery · {approval.quote.etaMinutes} min</p>}
          <button className="primary" disabled={busy} onClick={() => void submit({ type: 'approve', approvalId: approval.id })}>
            {approval.kind === 'budget' ? 'Update cart' : approval.kind === 'checkout' && approval.totalPaise > 200000 ? 'Continue to final confirmation' : 'Yes, place order'} · {money(approval.totalPaise)}
          </button>
        </section>}
        {order && <section className="approval delivery-status">
          <h2>Order status</h2>
          <p role="status">{deliverySteps.find(([status]) => status === order.status)?.[1] ?? 'Cancelled'} · {money(order.totalPaise)}</p>
          {order.status !== 'CANCELLED' && <ol className="delivery-steps" aria-label="Delivery progress">
            {deliverySteps.map(([status, name], index) => {
              const current = deliverySteps.findIndex(([step]) => step === order.status)
              return <li key={status} aria-current={current === index ? 'step' : undefined} data-done={index <= current}>
                <span aria-hidden="true">{index < current ? <Check size={13} /> : null}</span>{name}
              </li>
            })}
          </ol>}
        </section>}
        {error && <p className="notice" role="alert">{error}</p>}
      </div>
      <footer className="compose-area">
        <button className="mobile-cart" onClick={() => setSheetOpen(true)}><ReceiptText size={17} /> {receipt ? 'View receipt' : 'View order slip'} <strong>{money(receipt?.totalPaise ?? cart?.quote?.totalPaise ?? 0)}</strong></button>
        <form className="composer" onSubmit={event => { event.preventDefault(); if (draft.trim()) void submit({ type: 'message', text: draft.trim() }) }}>
          <textarea aria-label="Message Genie" placeholder="Ask for a meal…" rows={1} maxLength={1600} value={draft} disabled={!configured || busy} onChange={event => setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} />
          <button className="send" aria-label="Send message" disabled={!configured || busy || !draft.trim()}><ArrowUp size={23} /></button>
        </form>
      </footer>
    </section>
    <aside className="slip desktop-slip">{slip}</aside>
    <dialog className="cart-dialog" ref={sheet} aria-label="Order slip" onClose={() => setSheetOpen(false)}>
      <button className="close" onClick={() => setSheetOpen(false)} aria-label="Close order slip"><X size={21} /></button><div className="slip">{slip}</div>
    </dialog>
  </main>
}
