import { Printer, ReceiptText } from 'lucide-react'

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
  return <div className="receipt-paper">
    <div className="slip-header"><ReceiptText size={19} /><h2>Your receipt</h2></div>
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
  </div>
}
