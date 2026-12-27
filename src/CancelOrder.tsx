import { useEffect, useState } from 'react'
import type { ChatOrder } from '../shared/chat'

export function CancelOrder({ order, onCancelled }: { order: ChatOrder; onCancelled: (orderId: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [closed, setClosed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const eligible = order.status === 'PLACED' || order.status === 'ACCEPTED'
  const seconds = order.cancellableUntil ? Math.max(0, Math.ceil((Date.parse(order.cancellableUntil) - now) / 1000)) : undefined

  useEffect(() => {
    if (!eligible || !order.cancellableUntil || closed) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [eligible, order.cancellableUntil, closed])

  async function cancel() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await fetch('/api/orders/' + encodeURIComponent(order.orderId) + '/cancel', { method: 'POST' })
      if (!result.ok) {
        const failure = await result.json().catch(() => null)
        if (failure?.code === 'CANCELLATION_CLOSED') setClosed(true)
        throw new Error(failure?.error ?? 'Couldn’t cancel this order.')
      }
      onCancelled(order.orderId)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Couldn’t cancel this order.')
    } finally {
      setBusy(false)
    }
  }

  if (order.status === 'CANCELLED') return null
  if (!eligible && !busy && !error) return null
  return <div className="order-cancel">
    {eligible && !closed &&
      <button className="workspace-action action-danger" type="button" disabled={busy} onClick={() => void cancel()}>
        {busy ? 'Cancelling…' : 'Cancel order'}
      </button>}
    {eligible && !closed && seconds !== undefined && !busy &&
      <small>{seconds > 0 ? `${seconds}s to cancel` : 'Available until preparation starts'}</small>}
    {error && <p className="notice" role="alert">{error}</p>}
  </div>
}
