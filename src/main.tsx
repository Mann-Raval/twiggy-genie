import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUp, Clock, MapPin, ChevronDown, Leaf, ReceiptText, UserRound, X } from 'lucide-react'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/fraunces'
import { allergens, cities, diets } from '../shared/profile'
import { LiveGenie } from './LiveGenie'
import './style.css'

const prompt = 'Something spicy under ₹300 in 30 minutes. Vegetarian, no peanuts.'
const rupees = (amount: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(amount)
type Stage = 'empty' | 'preview' | 'blocked' | 'placed'
type Profile = { city: string; diet: string; allergens: string[]; budget: number; address: string | null }
const initialProfile = { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 600, address: '' }

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const result = await fetch(path, {
    method, headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (result.status === 204) return undefined as T
  const data = await result.json()
  if (!result.ok) throw new Error(data.error ?? 'Please try again.')
  return data
}

function App() {
  const live = new URLSearchParams(window.location.search).get('live') === '1'
  const [profile, setProfile] = useState<Profile | null>(null)
  const [stage, setStage] = useState<Stage>('empty')
  const [quantity, setQuantity] = useState(1)
  const [draft, setDraft] = useState('')
  const [request, setRequest] = useState('')
  const [notice, setNotice] = useState('')
  const [accountOpen, setAccountOpen] = useState(false)
  const [slipOpen, setSlipOpen] = useState(false)
  const composer = useRef<HTMLTextAreaElement>(null)
  const cartDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { void api<Profile>('/api/profile').then(setProfile).catch(() => {}) }, [])
  useEffect(() => {
    const dialog = cartDialog.current
    if (slipOpen && dialog && !dialog.open) dialog.showModal()
    if (!slipOpen && dialog?.open) dialog.close()
  }, [slipOpen])
  const total = rupees(quantity * 272)

  function send() {
    const value = draft.trim()
    if (!value) return
    setDraft('')
    setNotice('')
    if (value === prompt) {
      setRequest(value)
      setStage('preview')
      setQuantity(1)
    } else if (stage === 'preview' && quantity === 1 && /^make it (two|2)[.!]?$/i.test(value)) {
      setStage('blocked')
    } else if (stage === 'preview' && /^yes[.!]?$/i.test(value)) {
      setStage('placed')
    } else {
      setNotice(stage === 'empty' ? 'Try the example request to explore this prototype.' :
        'Use the actions below the order summary to continue the demo.')
    }
  }

  function slip() {
    return <>
      <div className="slip-header"><ReceiptText size={19} /><h2>{stage === 'placed' ? 'Your receipt' : 'Your order slip'}</h2></div>
      {stage === 'empty' ? <p className="slip-empty">Your picks will show up here.</p> : <>
        <div className="slip-line"><span>{quantity} × Mysore Masala Dosa</span><strong>{total}</strong></div>
        <p className="muted"><Clock size={14} /> About 20 min</p>
      </>}
      <div className="receipt-total"><span>Total</span><strong aria-live="polite">{stage === 'empty' ? '₹0' : total}</strong></div>
      {stage === 'placed' && <span className="stamp">Placed · demo</span>}
    </>
  }

  return <>
    <header className="topbar">
      <div className="top-content">
        <a className="brand" href="/" aria-label="Twiggy Genie home">twiggy<span>✦</span></a>
        <button className="location" onClick={() => setAccountOpen(true)}><MapPin size={16} />{profile?.city ?? 'Bengaluru'}<ChevronDown size={14} /></button>
        <a className="mode-link" href={live ? '/' : '/?live=1'}>{live ? 'Demo' : 'Live chat'}</a>
        <button className="account-button" onClick={() => setAccountOpen(true)}><UserRound size={17} /><span>{profile ? 'Profile' : 'Sign in'}</span></button>
      </div>
    </header>
    {live ? <LiveGenie key={profile ? 'signed-in' : 'guest'} signedIn={!!profile} onSignIn={() => setAccountOpen(true)} /> : <>
    <main className="layout">
      <section className="conversation" aria-label="Ordering demo">
        <p className="demo-label"><i /> Interactive prototype</p>
        {stage === 'empty' ? <div className="welcome">
          <div className="food-art" aria-hidden="true"><div className="plate"><div className="dosa"/><i className="chutney green"/><i className="chutney red"/><i className="chutney white"/></div></div>
          <h1>What sounds good?</h1>
          <p>Tell Genie what you’re craving.</p>
          <button className="suggestion" onClick={() => { setDraft(prompt); composer.current?.focus() }}>{prompt} <ArrowUp size={17} /></button>
        </div> : <div className="thread">
          <h1 className="thread-title">Your next meal</h1>
          <p className="user-message">{request}</p>
          <article className="match">
            <p className="muted">Sweet Corner 85 · Bengaluru</p>
            <h2>Mysore Masala Dosa <small>(Regular)</small></h2>
            <div className="dish-facts"><strong>₹272 each</strong><span><Clock size={16} />20 min</span><span>Spice 4/5</span><span className="veg"><Leaf size={16} />Veg</span></div>
            <p className="safety">No peanut listed. Cross-contact is unknown.</p>
          </article>
          <details className="trace"><summary>Demo tool activity</summary><p>search_restaurants · Bengaluru, veg, no peanut, under ₹300, within 30 min</p><p>add_to_cart · D2114 · {quantity} item{quantity === 1 ? '' : 's'}</p><p>preview_order · {total}</p></details>
          <section className="approval" aria-live="polite">
            {stage === 'blocked' ? <>
              <h2>Two would cost ₹544.</h2><p>Your limit is under ₹300. The slip still has one dosa.</p>
              <button className="primary" onClick={() => { setQuantity(2); setStage('preview') }}>Raise limit to ₹544 and update cart</button>
              <button className="text-button" onClick={() => setStage('preview')}>Keep one</button>
            </> : stage === 'placed' ? <>
              <h2>Demo order placed</h2><p>{quantity} dosa{quantity === 1 ? '' : 's'} · {total} · Simulated receipt</p>
              <button className="text-button" onClick={() => { setStage('empty'); setNotice('') }}>Start over</button>
            </> : <>
              <h2>Review your demo order</h2><p>{quantity} × Mysore Masala Dosa · {total} · 20 min</p>
              <button className="primary" onClick={() => setStage('placed')}>Yes, place demo order · {total}</button>
              {quantity === 1 && <button className="text-button" onClick={() => setStage('blocked')}>Make it two</button>}
            </>}
          </section>
        </div>}
        {notice && <p role="status" className="notice">{notice}</p>}
        <footer className="compose-area">
          <button className="mobile-cart" onClick={() => setSlipOpen(true)}><ReceiptText size={17} /> View order slip <strong>{stage === 'empty' ? '₹0' : total}</strong></button>
          <form className="composer" onSubmit={event => { event.preventDefault(); send() }}>
            <textarea ref={composer} aria-label="Message Genie" placeholder="Ask for a meal…" rows={1} value={draft} onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault()
                  send()
                }
              }} />
            <button className="send" aria-label="Send message" disabled={!draft.trim()}><ArrowUp size={23} /></button>
          </form>
        </footer>
      </section>
      <aside className="slip desktop-slip">{slip()}</aside>
    </main>
    <dialog className="cart-dialog" ref={cartDialog} onClose={() => setSlipOpen(false)}>
      <button className="close" onClick={() => setSlipOpen(false)} aria-label="Close order slip"><X size={21} /></button>
      <div className="slip">{slip()}</div>
    </dialog>
    </>}
    {accountOpen && <Account profile={profile} onProfile={setProfile} onClose={() => setAccountOpen(false)} />}
  </>
}

function Account({ profile, onProfile, onClose }: { profile: Profile | null; onProfile: (profile: Profile | null) => void; onClose: () => void }) {
  const [signup, setSignup] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  const values = profile ?? initialProfile

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const fields = { address: data.get('address'), city: data.get('city'), diet: data.get('diet'),
      allergens: data.getAll('allergens'), budget: Number(data.get('budget')) }
    const login = { email: data.get('email'), password: data.get('password') }
    setBusy(true)
    setError('')
    try {
      const result = profile ? await api<Profile>('/api/profile', 'PUT', fields) :
        await api<Profile>(signup ? '/api/auth/signup' : '/api/auth/login', 'POST', signup ? { ...fields, ...login } : login)
      onProfile(result)
      onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Please try again.')
    } finally { setBusy(false) }
  }

  return <dialog ref={dialog} className="account-dialog" aria-labelledby="account-title" onClose={onClose}>
    <button className="close" aria-label="Close account" onClick={onClose}><X size={21} /></button>
    <h2 id="account-title">{profile ? 'Delivery profile' : signup ? 'Create an account' : 'Sign in'}</h2>
    <form onSubmit={save}>
      {!profile && <>
        <label>Email <input type="email" name="email" autoComplete="email" required /></label>
        <label>Password <input type="password" name="password" autoComplete={signup ? 'new-password' : 'current-password'} minLength={12} maxLength={128} required /></label>
      </>}
      {(profile || signup) && <>
        <label>Delivery address <input name="address" defaultValue={values.address ?? ''} maxLength={500} autoComplete="street-address" required /></label>
        <div className="field-row">
          <div><label htmlFor="profile-city">City</label><select id="profile-city" name="city" defaultValue={values.city}>{cities.map(city => <option key={city}>{city}</option>)}</select></div>
          <div><label htmlFor="profile-diet">Diet</label><select id="profile-diet" name="diet" defaultValue={values.diet}>{diets.map(diet => <option key={diet}>{diet}</option>)}</select></div>
        </div>
        <label>Default budget (₹) <input name="budget" type="number" min="0.01" max="100000" step=".01" defaultValue={values.budget} required /></label>
        <fieldset><legend>Allergens to exclude</legend>{allergens.map(item => <label key={item}><input type="checkbox" name="allergens" value={item} defaultChecked={values.allergens.includes(item)} /> {item.replace('_', ' ')}</label>)}</fieldset>
      </>}
      {error && <p role="alert" className="notice">{error}</p>}
      <button className="primary" disabled={busy}>{profile ? 'Save profile' : signup ? 'Create account' : 'Sign in'}</button>
    </form>
    {profile ? <button className="text-button" disabled={busy} onClick={async () => {
      setBusy(true)
      try { await api('/api/auth/logout', 'POST'); onProfile(null); onClose() }
      catch { setError('Could not sign out. Try again.'); setBusy(false) }
    }}>Sign out</button> : <button className="text-button" disabled={busy} onClick={() => { setSignup(!signup); setError('') }}>{signup ? 'Already have an account? Sign in' : 'Create an account'}</button>}
  </dialog>
}

createRoot(document.getElementById('root')!).render(<App />)
