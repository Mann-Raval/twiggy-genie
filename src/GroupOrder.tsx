import { Link2, ShoppingBag, UsersRound, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { formatRupees as money } from './Receipt'

type Invite = { token?: string; expiresAt: string | null }
type GroupMenu = { restaurant: { name: string; cuisine: string }; dishes: { id: string; name: string; pricePaise: number; allergens: string[] }[] }

export function GroupInvite({ disabled }: { disabled: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const linkId = useId()
  const [invite, setInvite] = useState<Invite | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const shareUrl = invite?.token ? new URL(`/group#${invite.token}`, window.location.origin).href : ''

  async function update(method: 'GET' | 'POST' | 'DELETE') {
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      const response = await fetch('/api/group/invite', { method })
      const result = response.status === 204 ? { expiresAt: null } : await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Couldn’t update the invitation.')
      setInvite(result)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Couldn’t update the invitation.')
    } finally { setBusy(false) }
  }

  async function copyLink() {
    setError('')
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
    } catch { setError('Select and copy the invitation link directly.') }
  }

  return <>
    <button className="workspace-action" type="button" disabled={disabled} onClick={() => {
      dialog.current?.showModal()
      void update('GET')
    }}><UsersRound size={16} aria-hidden="true" /> Invite friends</button>
    <dialog className="assistant-dialog" ref={dialog} aria-labelledby={titleId} onCancel={event => { if (busy) event.preventDefault() }}
      onClose={() => { setInvite(null); setCopied(false); setError('') }}>
      <button className="close" type="button" aria-label="Close group invitation" disabled={busy} onClick={() => dialog.current?.close()}><X size={20} /></button>
      <h2 id={titleId}>Order together</h2>
      <p>Friends can add dishes from your cart’s restaurant. Your saved diet, allergen and budget checks apply. You review and place the order.</p>
      {shareUrl && <>
        <label htmlFor={linkId}>Private invitation link</label>
        <div className="assistant-copy-row"><input id={linkId} value={shareUrl} readOnly onFocus={event => event.target.select()} />
          <button className="workspace-action" type="button" onClick={() => void copyLink()}><Link2 size={16} aria-hidden="true" /> Copy link</button></div>
      </>}
      <p>{invite?.expiresAt ? `Invitation expires at ${new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(new Date(invite.expiresAt))}.`
        : 'The invitation lasts one hour and closes when the order is placed.'}</p>
      <div className="assistant-actions">
        {!shareUrl && <button type="button" className="primary" disabled={busy || !invite} onClick={() => void update('POST')}>
          {invite?.expiresAt ? 'Replace link' : 'Create invitation'}
        </button>}
        {invite?.expiresAt && <button type="button" className="workspace-action" disabled={busy} onClick={() => void update('DELETE')}>Stop sharing</button>}
      </div>
      {copied && <p role="status">Link copied.</p>}
      {error && <p className="notice" role="alert">{error}</p>}
    </dialog>
  </>
}

export function GroupGuest() {
  const [menu, setMenu] = useState<GroupMenu | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<{ dishId: string; requestId: string } | null>(null)
  const token = window.location.hash.slice(1)

  async function load(signal?: AbortSignal) {
    const response = await fetch('/api/group/menu', { signal, headers: { Authorization: `Group ${token}` } })
    const data = await response.json()
    if (!response.ok) {
      setMenu(null)
      throw new Error(data.error ?? 'This shared menu is unavailable.')
    }
    setMenu(data)
  }

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal).catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [token])

  async function add(dish: GroupMenu['dishes'][number]) {
    if (busy) return
    setBusy(true)
    setNotice('')
    setError('')
    if (request.current?.dishId !== dish.id) request.current = { dishId: dish.id, requestId: crypto.randomUUID() }
    try {
      const response = await fetch('/api/group/items', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Group ${token}` },
        body: JSON.stringify(request.current) })
      if (!response.ok) {
        request.current = null
        if (response.status === 404) setMenu(null)
        const failure = await response.json()
        throw new Error(failure.error ?? 'Couldn’t add that dish.')
      }
      request.current = null
      setNotice(`${dish.name} added to the group cart.`)
      await load()
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Couldn’t confirm that addition. Try the same dish again.') }
    finally { setBusy(false) }
  }

  return <main className="group-page">
    <a className="brand" href="/" aria-label="Twiggy Genie home">twiggy<span>✦</span></a>
    <section className="group-menu" aria-labelledby="group-menu-title">
      <h1 id="group-menu-title">{menu?.restaurant.name ?? 'Shared menu'}</h1>
      {menu && <p>{menu.restaurant.cuisine} · The host reviews and places the order.</p>}
      {!menu && !error && <p role="status">Opening the invitation…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p className="notice" role="alert">{error}</p>}
      {menu && !menu.dishes.length && <p>No more dishes fit the current cart and budget.</p>}
      {menu?.dishes.map(dish => <div className="explore-dish" key={dish.id}>
        <div><strong>{dish.name}</strong><p>{money(dish.pricePaise)}{dish.allergens.length > 0 && ` · Listed allergens: ${dish.allergens.map(tag => tag.replaceAll('_', ' ')).join(', ')}`}</p></div>
        <button className="workspace-action" type="button" disabled={busy} aria-label={`Add ${dish.name}`} onClick={() => void add(dish)}><ShoppingBag size={15} aria-hidden="true" /> Add</button>
      </div>)}
    </section>
  </main>
}
