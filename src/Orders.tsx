import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ChatOrder } from '../shared/chat'
import { formatRupees, Receipt } from './Receipt'
import { CancelOrder } from './CancelOrder'

const deliverySteps = [
  ['PLACED', 'Placed'], ['ACCEPTED', 'Accepted'], ['PREPARING', 'Preparing'],
  ['OUT_FOR_DELIVERY', 'On the way'], ['DELIVERED', 'Delivered'],
] as const

export function orderStatusLabel(status: string) {
  return deliverySteps.find(([code]) => code === status)?.[1] ?? 'Cancelled'
}

export function orderLink(orderId: string) {
  return '/orders?order=' + encodeURIComponent(orderId)
}

export function useOrderTracking(order: ChatOrder | null) {
  const [update, setUpdate] = useState<Pick<ChatOrder, 'orderId' | 'status'> | null>(null)
  const orderId = order?.orderId
  const status = update && update.orderId === orderId ? update.status : order?.status
  const terminal = status === 'DELIVERED' || status === 'CANCELLED'
  useEffect(() => {
    if (!orderId || terminal) return
    const source = new EventSource('/api/orders/' + orderId + '/events')
    source.addEventListener('order', (event: MessageEvent<string>) => {
      const current: Pick<ChatOrder, 'orderId' | 'status'> = JSON.parse(event.data)
      if (current.orderId === orderId) setUpdate(previous =>
        previous?.orderId === current.orderId && previous.status === 'CANCELLED' ? previous : current)
      if (current.status === 'DELIVERED' || current.status === 'CANCELLED') source.close()
    })
    return () => source.close()
  }, [orderId, terminal])
  return {
    tracked: order && status ? { ...order, status } : order,
    markCancelled: (orderId: string) => setUpdate({ orderId, status: 'CANCELLED' }),
  }
}

type OrdersResponse = { orders: ChatOrder[]; nextOffset: number | null }
type OrderDetail = ChatOrder & { history: { at: string }[] }
const orderDate = (date: string) => new Date(date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

export function Orders({ signedIn, onSignIn }: { signedIn: boolean; onSignIn: () => void }) {
  const [orders, setOrders] = useState<ChatOrder[]>([])
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(window.location.search).get('order'))
  const [externalOrder, setExternalOrder] = useState<ChatOrder | null>(null)
  const [detailError, setDetailError] = useState('')
  const selected = orders.find(order => order.orderId === selectedId)
  const { tracked, markCancelled } = useOrderTracking(selected ?? (externalOrder?.orderId === selectedId ? externalOrder : null))

  async function loadOrders(offset: number, signal?: AbortSignal) {
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/orders?offset=' + offset, { signal })
      if (!response.ok) throw new Error()
      const page: OrdersResponse = await response.json()
      setOrders(previous => offset ? [...previous, ...page.orders.filter(order => !previous.some(item => item.orderId === order.orderId))] : page.orders)
      setNextOffset(page.nextOffset)
      setSelectedId(previous => previous ?? page.orders[0]?.orderId ?? null)
    } catch {
      if (!signal?.aborted) setError('Couldn’t load your orders. Try again.')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    if (!signedIn) return
    const controller = new AbortController()
    void loadOrders(0, controller.signal)
    return () => controller.abort()
  }, [signedIn])

  useEffect(() => {
    setDetailError('')
    if (!signedIn || !selectedId || selected) return
    const controller = new AbortController()
    void fetch('/api/orders/' + encodeURIComponent(selectedId), { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error()
      const order: OrderDetail = await response.json()
      if (!controller.signal.aborted) setExternalOrder({ ...order, placedAt: order.history[0]?.at })
    }).catch(() => { if (!controller.signal.aborted) setDetailError('Couldn’t open that order.') })
    return () => controller.abort()
  }, [signedIn, selectedId, selected])

  function selectOrder(orderId: string) {
    setSelectedId(orderId)
    window.history.replaceState(null, '', orderLink(orderId))
  }

  if (!signedIn) return <main className="live-login">
    <h1>Your orders</h1><p>Sign in to view deliveries and receipts.</p>
    <button className="primary" onClick={onSignIn}>Sign in to view orders</button>
  </main>

  const currentStep = deliverySteps.findIndex(([code]) => code === tracked?.status)
  return <main className="orders-page">
    <h1>Your orders</h1>
    {error && <p className="notice" role="alert">{error} <button className="workspace-action" onClick={() => void loadOrders(0)}>Try again</button></p>}
    {loading && !orders.length && <p role="status">Loading your orders…</p>}
    {!loading && !error && !orders.length && !tracked && !selectedId && <section className="approval orders-empty"><p>No orders yet.</p><a className="workspace-action" href="/">Order with Genie</a></section>}
    <div className="orders-grid">
      {orders.length > 0 && <nav className="orders-list" aria-label="Order history">
        {orders.map(order => <button key={order.orderId} type="button" className="order-list-item"
          aria-current={selectedId === order.orderId ? 'true' : undefined} onClick={() => selectOrder(order.orderId)}>
          <strong>{order.lines?.[0]?.name ?? 'Simulated order'}</strong>
          <span>{orderStatusLabel(tracked?.orderId === order.orderId ? tracked.status : order.status)} · {formatRupees(order.totalPaise)}</span>
          {order.placedAt && <time dateTime={order.placedAt}>{orderDate(order.placedAt)}</time>}
        </button>)}
        {nextOffset !== null && <button className="workspace-action" disabled={loading}
          onClick={() => void loadOrders(nextOffset)}>Load earlier orders</button>}
      </nav>}
      {detailError && <p className="notice" role="alert">{detailError}</p>}
      {tracked && <section className="order-detail" aria-label="Selected order">
        <div className="approval delivery-status">
          <h2>Delivery status</h2>
          <p role="status">{orderStatusLabel(tracked.status)} · {formatRupees(tracked.totalPaise)}</p>
          <CancelOrder key={tracked.orderId} order={tracked} onCancelled={orderId => {
            markCancelled(orderId)
            setOrders(previous => previous.map(order => order.orderId === orderId ? { ...order, status: 'CANCELLED' } : order))
            setExternalOrder(previous => previous?.orderId === orderId ? { ...previous, status: 'CANCELLED' } : previous)
          }} />
          {currentStep >= 0 && <ol className="delivery-steps" aria-label="Delivery progress">
            {deliverySteps.map(([step, label], index) => <li key={step} data-done={index <= currentStep}
              aria-current={index === currentStep ? 'step' : undefined}>
              <span aria-hidden="true">{index < currentStep ? <Check size={13} /> : null}</span>{label}
            </li>)}
          </ol>}
        </div>
        <Receipt key={tracked.orderId} {...tracked} />
      </section>}
    </div>
  </main>
}
