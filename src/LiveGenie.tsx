import { ArrowDown, ArrowUp, Clock, Mic, Minus, Plus, ShoppingBag, Square, Trash2, Volume2, X } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react'
import Markdown from 'react-markdown'
import type { ChatApproval, ChatCart, ChatEvent, ChatInput, ChatMessage, ChatOrder } from '../shared/chat'
import { OrderingGuide, Welcome } from './Welcome'
import { demoMeals } from './demo-meals'
import { formatRupees as money } from './Receipt'
import { orderLink, orderStatusLabel, useOrderTracking } from './Orders'
import { useDictation } from './useDictation'
import { useReadAloud } from './useReadAloud'
import { AssistantConnection } from './AssistantConnection'
import { GroupInvite } from './GroupOrder'

type ToolTrace = Extract<ChatEvent, { type: 'trace' }>

const replyElements = ['p', 'strong', 'em', 'ul', 'ol', 'li', 'code', 'pre', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr']

const GenieReply = memo(function GenieReply({ text, replyRef }: { text: string; replyRef?: Ref<HTMLDivElement> }) {
  return <div className="match genie-reply" ref={replyRef}>
    <Markdown allowedElements={replyElements} skipHtml unwrapDisallowed>{text}</Markdown>
  </div>
})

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

type DeliveryPreferences = { diet: string; allergens: string[]; budget: number }
const dietLabels: Record<string, string> = { veg: 'Vegetarian', nonveg: 'Non-vegetarian', jain: 'Jain', eggetarian: 'Eggetarian' }

export function LiveGenie({ profile, onSignIn }: { profile: DeliveryPreferences | null; onSignIn: () => void }) {
  const signedIn = Boolean(profile)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [cart, setCart] = useState<ChatCart | null>(null)
  const [approval, setApproval] = useState<ChatApproval | null>(null)
  const [portionOptions, setPortionOptions] = useState<string[]>([])
  const [order, setOrder] = useState<ChatOrder | null>(null)
  const [hasDelivered, setHasDelivered] = useState(false)
  const [trace, setTrace] = useState<ToolTrace[]>([])
  const [draft, setDraft] = useState('')
  const [streaming, setStreaming] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const [busy, setBusy] = useState(false)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [resetError, setResetError] = useState('')
  const [cartError, setCartError] = useState('')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [showLatest, setShowLatest] = useState(false)
  const sheet = useRef<HTMLDialogElement>(null)
  const resetDialog = useRef<HTMLDialogElement>(null)
  const clearDialog = useRef<HTMLDialogElement>(null)
  const clearVersion = useRef<number | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const lastReply = useRef<HTMLDivElement>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const cartVersion = useRef<number | null>(null)
  const following = useRef(true)
  const currentRequest = useRef<AbortController | null>(null)
  const active = useRef(false)
  const tracked = useOrderTracking(order)
  const dictation = useDictation()
  const readAloud = useReadAloud()
  const recording = dictation.phase !== 'idle'
  const withTranscript = (text: string) => text ? [draft.trimEnd(), text].filter(Boolean).join(' ') : draft
  const composerText = withTranscript(dictation.transcript)
  const canSend = configured !== null && !busy && composerText.trim().length > 0 && composerText.length <= 1600

  function jumpToLatest() {
    following.current = true
    setShowLatest(false)
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight
  }

  useLayoutEffect(() => {
    if (following.current && transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight
  }, [messages, streaming, approval, trace.length, busy, portionOptions, tracked?.status, error])

  function startDraft(prompt: string) {
    dictation.cancel()
    setDraft(prompt)
    composer.current?.focus()
  }

  useEffect(() => {
    if (!signedIn) return
    let mounted = true
    void fetch('/api/chat').then(async response => {
      if (!response.ok) throw new Error('Could not load the conversation.')
      const snapshot = await response.json()
      if (!mounted) return
      setMessages(snapshot.messages)
      setApproval(snapshot.approval)
      setPortionOptions(snapshot.portionOptions ?? [])
      setConfigured(snapshot.configured)
      setHasDelivered(snapshot.order?.status === 'DELIVERED')
    }).catch(() => { if (mounted) setError('Could not load live chat.') })
    const refreshCart = () => {
      if (active.current) return
      void fetch('/api/cart').then(async response => {
        if (!response.ok) return
        const snapshot: ChatCart = await response.json()
        if (!mounted || active.current || (cartVersion.current !== null && snapshot.version < cartVersion.current)) return
        if (cartVersion.current !== null && snapshot.version > cartVersion.current) {
          setApproval(null)
          setPortionOptions([])
          setAnnouncement('Your cart was updated. Review it before checkout.')
        }
        cartVersion.current = snapshot.version
        setCart(snapshot)
      }).catch(() => {})
    }
    refreshCart()
    const timer = window.setInterval(refreshCart, 4000)
    return () => { mounted = false; window.clearInterval(timer); currentRequest.current?.abort() }
  }, [signedIn])

  useEffect(() => {
    if (tracked?.status === 'DELIVERED') setHasDelivered(true)
  }, [tracked?.status])

  useEffect(() => {
    const input = composer.current
    if (input && dictation.transcript) input.scrollTop = input.scrollHeight
  }, [dictation.transcript])

  useEffect(() => {
    if (sheetOpen && !sheet.current?.open) sheet.current?.showModal()
    else if (!sheetOpen && sheet.current?.open) sheet.current.close()
  }, [sheetOpen])

  async function startNewChat() {
    if (active.current) return
    dictation.cancel()
    readAloud.stop()
    active.current = true
    setBusy(true)
    setResetError('')
    try {
      const response = await fetch('/api/chat', { method: 'DELETE' })
      if (!response.ok) {
        const failure = await response.json().catch(() => null)
        throw new Error(failure?.error ?? 'Couldn’t start a new chat. Try again.')
      }
      setMessages([])
      setApproval(null)
      setPortionOptions([])
      setOrder(null)
      setTrace([])
      setDraft('')
      setStreaming('')
      setAnnouncement('')
      setError('')
      jumpToLatest()
      resetDialog.current?.close()
      requestAnimationFrame(() => composer.current?.focus())
    } catch (failure) {
      setResetError(failure instanceof Error ? failure.message : 'Couldn’t start a new chat. Try again.')
    } finally {
      active.current = false
      setBusy(false)
    }
  }

  async function removeFromCart(expectedVersion: number, dishId?: string) {
    if (active.current) return
    active.current = true
    setBusy(true)
    setCartError('')
    try {
      const response = await fetch(dishId ? `/api/cart/items/${encodeURIComponent(dishId)}` : '/api/cart', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedVersion }),
      })
      const updated = await response.json().catch(() => null)
      if (!response.ok || !updated) throw new Error(updated?.error ?? 'Couldn’t update your cart. Try again.')
      cartVersion.current = updated.version
      setCart(updated)
      setApproval(null)
      setPortionOptions([])
      setAnnouncement(dishId ? 'Item removed from your cart.' : 'Cart cleared.')
      clearDialog.current?.close()
    } catch (failure) {
      setCartError(failure instanceof Error ? failure.message : 'Couldn’t update your cart. Try again.')
    } finally {
      active.current = false
      setBusy(false)
    }
  }

  async function submit(input: ChatInput) {
    if (active.current || configured === null) return
    dictation.cancel()
    readAloud.stop()
    const controller = new AbortController()
    currentRequest.current = controller
    active.current = true
    setBusy(true)
    setError('')
    setStreaming('')
    setAnnouncement('')
    setApproval(null)
    setPortionOptions([])
    if (tracked && ['DELIVERED', 'CANCELLED'].includes(tracked.status)) setOrder(null)
    setTrace([])
    if (input.type === 'message') setDraft('')
    jumpToLatest()
    const userText = input.type === 'message' ? input.text : input.type === 'quantity' ? `Change cart quantity to ${input.quantity}.` : 'Yes, confirm.'
    setMessages(previous => [...previous, { role: 'user', text: userText }])
    try {
      const response = await fetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: controller.signal,
      })
      let finished = false
      await consumeStream(response, event => {
        if (event.type === 'delta') setStreaming(previous => previous + event.text)
        if (event.type === 'trace') setTrace(previous => [...previous, event])
        if (event.type === 'cart') {
          cartVersion.current = event.cart.version
          setCart(event.cart)
        }
        if (event.type === 'approval') setApproval(event.approval)
        if (event.type === 'choice') setPortionOptions(event.options)
        if (event.type === 'order') setOrder(event.order)
        if (event.type === 'error') { finished = true; setError(event.text) }
        if (event.type === 'complete') {
          finished = true
          setMessages(event.messages)
          const reply = event.messages.at(-1)
          if (reply?.role === 'assistant') setAnnouncement('Genie’s reply is ready.')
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

  const cartCount = cart?.lines.reduce((sum, line) => sum + line.quantity, 0) ?? 0
  function changeQuantity(dishId: string, quantity: number) {
    if (!cart || active.current || configured === null) return
    setSheetOpen(false)
    void submit({ type: 'quantity', dishId, quantity, expectedVersion: cart.version })
  }
  const slip = <>
    <div className="slip-header"><ShoppingBag size={19} /><h2>Your cart</h2><span className="cart-count" aria-live="polite">{cartCount} {cartCount === 1 ? 'item' : 'items'}</span></div>
    {cart?.quote?.lines.map(line => <div key={line.dishId} className="cart-item">
      <div className="slip-line cart-line"><span>{line.quantity} × {line.name}</span><b>{money(line.quantity * line.unitPricePaise)}</b></div>
      <div className="cart-line-actions">
        <div className="quantity-stepper" role="group" aria-label={`Quantity for ${line.name}`}>
          <button type="button" disabled={busy || configured === null || line.quantity <= 1} aria-label={`Decrease ${line.name}`}
            onClick={() => changeQuantity(line.dishId, line.quantity - 1)}><Minus size={15} aria-hidden="true" /></button>
          <span>{line.quantity}</span>
          <button type="button" disabled={busy || configured === null || line.quantity >= 99} aria-label={`Increase ${line.name}`}
            onClick={() => changeQuantity(line.dishId, line.quantity + 1)}><Plus size={15} aria-hidden="true" /></button>
        </div>
        <button className="cart-remove" type="button" disabled={busy} aria-label={`Remove ${line.name}`} title={`Remove ${line.name}`}
          onClick={() => void removeFromCart(cart.version, line.dishId)}><X size={16} aria-hidden="true" /></button>
      </div>
    </div>)}
    {!cart?.lines.length && <p className="slip-empty">{cart ? 'Your cart is empty. Ask Genie for a meal to get started.' : 'Loading your cart…'}</p>}
    {cart?.blocker && <p className="notice">{cart.blocker.message}</p>}
    {!!cart?.quote?.etaMinutes && <p className="muted"><Clock size={14} /> About {cart.quote.etaMinutes} min</p>}
    <div className="receipt-total"><span>Total</span><strong>{money(cart?.quote?.totalPaise ?? 0)}</strong></div>
    {cart && cartCount > 0 && <div className="cart-slip-actions">
      {!approval && <button className="workspace-action" type="button" disabled={busy || configured === null || Boolean(cart.blocker)} onClick={() => {
        setSheetOpen(false)
        void submit({ type: 'message', text: 'Review my cart' })
      }}>Review cart</button>}
      <GroupInvite disabled={busy || Boolean(cart.blocker)} />
      <button className="text-button cart-clear" type="button" disabled={busy} onClick={() => {
        setCartError('')
        clearVersion.current = cart.version
        clearDialog.current?.showModal()
      }}><Trash2 size={16} aria-hidden="true" /> Clear cart</button>
    </div>}
    {cartError && <p className="notice" role="alert">{cartError}</p>}
  </>
  if (!signedIn) return <main className="live-login">
    <Welcome onSignIn={onSignIn} />
    <OrderingGuide />
  </main>

  return <main className="layout live-workspace">
    <section className="conversation workspace-chat" aria-label="Genie live chat">
      <header className="workspace-heading">
        <div><h1>{messages.length ? 'Live chat' : 'Genie'}</h1><p>{dietLabels[profile?.diet ?? '']}{profile && <> · {money(profile.budget * 100)} budget</>}</p></div>
        <AssistantConnection />
      </header>
      <div className="workspace-transcript" aria-label="Conversation transcript" role="region" tabIndex={0} ref={transcript} onScroll={() => {
        const element = transcript.current
        if (!element) return
        following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 72
        setShowLatest(!following.current)
      }}>
      {messages.length === 0 && <Welcome disabled={configured === null} onTry={startDraft} />}
      {configured === false && <p className="notice">The meal examples work here. Free-form chat needs a model configured on the server.</p>}
      <div className="thread live-thread">
        {messages.map((message, index) => message.role === 'user'
          ? <p key={index} className="user-message">{message.text}</p>
          : <GenieReply key={index} text={message.text} replyRef={index === messages.length - 1 ? lastReply : undefined} />)}
        {streaming && <GenieReply text={streaming} />}
        <div className="sr-only" role="status" aria-atomic="true">{announcement}</div>
        {readAloud.supported && !busy && messages.at(-1)?.role === 'assistant' && <div className="meal-examples">
          <button type="button" disabled={recording} aria-pressed={readAloud.reading}
            onClick={() => readAloud.toggle(lastReply.current?.innerText ?? '')}>
            {readAloud.reading ? <Square size={15} aria-hidden="true" /> : <Volume2 size={17} aria-hidden="true" />}
            {readAloud.reading ? 'Stop reading' : 'Listen to reply'}
          </button>
          {readAloud.error && <p role="status">{readAloud.error}</p>}
        </div>}
        {trace.length > 0 && <details className="trace"><summary>Tool activity · {trace.filter(item => item.outcome === 'running').length}</summary>
          {trace.map((item, index) => <p key={index}>{item.tool} · {item.outcome}{item.elapsedMs === undefined ? '' : ` · ${item.elapsedMs} ms`}</p>)}
        </details>}
        <div role="status">{busy && !streaming ? 'Genie is working…' : ''}</div>
        {portionOptions.length > 0 && <div className="meal-examples" aria-label="Portion options">
          {portionOptions.map(option => <button type="button" key={option} disabled={busy} onClick={() => startDraft(option)}>
            {option[0].toUpperCase() + option.slice(1)}
          </button>)}
        </div>}
        {approval && <section className="approval">
          <h2>{approval.kind === 'replace' ? 'Switch restaurants' : approval.kind === 'budget' ? 'Approve a budget change' : approval.kind === 'second' ? 'Confirm high-value order' : 'Review your order'}</h2>
          {approval.quote?.lines.map(line => <p key={line.dishId}>{line.quantity} × {line.name} · {money(line.quantity * line.unitPricePaise)}</p>)}
          {approval.quote && <p>Estimated delivery · {approval.quote.etaMinutes} min</p>}
          <button className="primary" disabled={busy} onClick={() => void submit({ type: 'approve', approvalId: approval.id })}>
            {approval.kind === 'replace' ? 'Replace cart' : approval.kind === 'budget' ? 'Update cart' : approval.kind === 'checkout' && approval.totalPaise > 200000 ? 'Continue to final confirmation' : 'Yes, place order'} · {money(approval.totalPaise)}
          </button>
        </section>}
        {tracked && <div className="chat-order-link">
          <span role="status">{orderStatusLabel(tracked.status)} · {money(tracked.totalPaise)}</span>
          <a href={orderLink(tracked.orderId)}>{['DELIVERED', 'CANCELLED'].includes(tracked.status) ? 'View order' : 'Track order'}</a>
        </div>}
        {error && <p className="notice" role="alert">{error}</p>}
      </div>
      </div>
      <footer className="compose-area">
        {showLatest && <button className="workspace-action latest-reply" type="button" onClick={jumpToLatest}><ArrowDown size={15} aria-hidden="true" /> Latest reply</button>}
        <div className="meal-examples chat-actions">
          <button type="button" disabled={busy || configured === null} onClick={() => startDraft('What should I eat now?')}>Suggest a meal for now</button>
          {messages.length > 0 && !cartCount && <button type="button" disabled={busy || configured === null} onClick={() => startDraft(demoMeals[1].prompt)}>{demoMeals[1].label}</button>}
          {hasDelivered && cart && !cartCount && <button type="button" disabled={busy || configured === null} onClick={() => startDraft('Order my usual')}>Order my usual</button>}
          {messages.length > 0 && <button type="button" disabled={busy || configured === null} onClick={() => {
            dictation.cancel()
            readAloud.stop()
            setResetError('')
            resetDialog.current?.showModal()
          }}><Plus size={15} aria-hidden="true" /> New chat</button>}
        </div>
        <button className="mobile-cart" onClick={() => setSheetOpen(true)}><ShoppingBag size={17} /> View cart · {cartCount} {cartCount === 1 ? 'item' : 'items'} <strong>{money(cart?.quote?.totalPaise ?? 0)}</strong></button>
        <form className="composer" onSubmit={event => { event.preventDefault(); if (canSend) void submit({ type: 'message', text: composerText.trim() }) }}>
          <textarea ref={composer} aria-label="Message Genie" placeholder="Type your own meal request…" rows={1} maxLength={1600} value={composerText} readOnly={recording} disabled={configured === null || busy} onChange={event => setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} />
          <button className="dictation-button" type="button" aria-label={recording ? 'Stop dictation' : 'Dictate message'} aria-pressed={recording}
            title="Dictate a message in Indian English" disabled={configured === null || busy || dictation.phase === 'finishing'}
            onClick={() => {
              readAloud.stop()
              dictation.toggle(transcript => {
                const next = withTranscript(transcript)
                if (next.length > 1600) return false
                setDraft(next)
                return true
              })
            }}>{recording ? <Square size={17} /> : <Mic size={20} />}</button>
          <button className="send" aria-label="Send message" disabled={!canSend}><ArrowUp size={23} /></button>
        </form>
        <p className="dictation-status" role="status">{dictation.status}</p>
      </footer>
    </section>
    <aside className="workspace-side" aria-label="Cart">
      <div className="slip desktop-slip">{slip}</div>
      {profile && <section className="workspace-preferences" aria-label="Ordering preferences">
        <h2>Ordering preferences</h2>
        <p>{dietLabels[profile.diet]} · {money(profile.budget * 100)} saved budget</p>
        {profile.allergens.length > 0 && <p>Exclude {profile.allergens.map(tag => tag.replaceAll('_', ' ')).join(', ')}</p>}
        <p className="muted">Checks use menu allergen labels. Cross-contact is unknown.</p>
        <button className="text-button" type="button" onClick={onSignIn}>Edit preferences</button>
      </section>}
    </aside>
    <dialog className="cart-dialog" ref={sheet} aria-label="Your cart" onClose={event => { if (event.currentTarget === event.target) setSheetOpen(false) }}>
      <button className="close" onClick={() => setSheetOpen(false)} aria-label="Close cart"><X size={21} /></button><div className="slip">{slip}</div>
    </dialog>
    <dialog className="reset-chat-dialog" ref={resetDialog} aria-labelledby="reset-chat-title" onCancel={event => { if (busy) event.preventDefault() }}>
      <h2 id="reset-chat-title">Start a new chat?</h2>
      <p>This clears this conversation and any pending chat approval. Your cart and orders are kept.</p>
      {resetError && <p className="notice" role="alert">{resetError}</p>}
      <div>
        <button type="button" className="text-button" disabled={busy} onClick={() => resetDialog.current?.close()}>Keep chat</button>
        <button type="button" className="primary" disabled={busy} onClick={() => void startNewChat()}>Start new chat</button>
      </div>
    </dialog>
    <dialog className="reset-chat-dialog" ref={clearDialog} aria-labelledby="clear-cart-title" onClose={() => setCartError('')}
      onCancel={event => { if (busy) event.preventDefault() }}>
      <h2 id="clear-cart-title">Clear your cart?</h2>
      <p>This removes every item in your cart.</p>
      {cartError && <p className="notice" role="alert">{cartError}</p>}
      <div>
        <button type="button" className="text-button" disabled={busy} onClick={() => clearDialog.current?.close()}>Keep items</button>
        <button type="button" className="primary" disabled={busy} onClick={() => {
          if (clearVersion.current !== null) void removeFromCart(clearVersion.current)
        }}>Clear cart</button>
      </div>
    </dialog>
  </main>
}
