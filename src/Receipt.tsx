import { GripHorizontal, Printer, ReceiptText } from 'lucide-react'
import { useRef, useState, type PointerEvent } from 'react'

export const formatRupees = (amount: number) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0,
}).format(amount / 100)

export function Receipt({ totalPaise, status, lines, placedAt, orderId }: {
  totalPaise: number
  status: string
  lines?: { dishId: string; name: string; quantity: number; unitPricePaise: number }[]
  placedAt?: string
  orderId?: string
}) {
  const [detached, setDetached] = useState(false)
  const [feed, setFeed] = useState(0)
  const paper = useRef<HTMLDivElement>(null)
  const pull = useRef<{ pointerId: number; startY: number } | null>(null)

  function releasePaper() {
    if (paper.current) paper.current.style.removeProperty('--receipt-pull')
    pull.current = null
    setDetached(true)
  }

  function startPull(event: PointerEvent<HTMLDivElement>) {
    if (pull.current || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pull.current = { pointerId: event.pointerId, startY: event.clientY }
  }

  function movePull(event: PointerEvent<HTMLDivElement>) {
    const active = pull.current
    if (!active || active.pointerId !== event.pointerId) return
    const distance = Math.max(0, event.clientY - active.startY)
    if (distance >= 64) releasePaper()
    else paper.current?.style.setProperty('--receipt-pull', `${distance * .3}px`)
  }

  function endPull(event: PointerEvent<HTMLDivElement>) {
    if (pull.current?.pointerId !== event.pointerId) return
    pull.current = null
    paper.current?.style.removeProperty('--receipt-pull')
  }

  return <div className="receipt-printer" data-detached={detached}>
    <div className="printer-body">
      <div className="printer-screen">
        <Printer size={20} aria-hidden="true" />
        <div><p>Receipt printer</p><strong>{formatRupees(totalPaise)}</strong></div>
        <span className="printer-light" aria-hidden="true" />
      </div>
      <div className="printer-controls">
        <span role="status">{detached ? 'Paper detached' : 'Ready to tear'}</span>
        <button type="button" onClick={() => {
          if (!detached) releasePaper()
          else {
            setDetached(false)
            setFeed(previous => previous + 1)
          }
        }}>{detached ? 'Feed again' : 'Tear off'}</button>
      </div>
      <div className="printer-slot" aria-hidden="true" />
    </div>
    <div className="receipt-sheet" key={feed} ref={paper}>
    <div className="receipt-paper">
    <div className="slip-header"><ReceiptText size={19} /><h2>{orderId ? 'Latest receipt' : 'Your receipt'}</h2></div>
    <div className="receipt-meta">
      <p>Simulated order</p>
      {orderId && <p>Order <code>{orderId.slice(0, 8).toUpperCase()}</code></p>}
      {placedAt && <time dateTime={placedAt}>{new Date(placedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</time>}
    </div>
    {!!lines?.length && <ul className="receipt-items">{lines.map(line => (
      <li key={line.dishId}>
        <span>{line.name}<small>{line.quantity} × {formatRupees(line.unitPricePaise)}</small></span>
        <b>{formatRupees(line.quantity * line.unitPricePaise)}</b>
      </li>
    ))}</ul>}
    <div className="receipt-total"><span>Total</span><strong>{formatRupees(totalPaise)}</strong></div>
    <div className="receipt-actions">
      <span className="stamp" data-cancelled={status === 'CANCELLED'}>{status.replaceAll('_', ' ').toLowerCase()}</span>
      <button className="print-button" onClick={() => window.print()}><Printer size={16} /> Print<span className="sr-only"> receipt</span></button>
    </div>
    {!detached && <div className="receipt-grip" aria-hidden="true"
      onPointerDown={startPull} onPointerMove={movePull} onPointerUp={endPull} onPointerCancel={endPull} onLostPointerCapture={endPull}>
      <GripHorizontal size={21} /> Pull to tear
    </div>}
    </div>
    </div>
  </div>
}
