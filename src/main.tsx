import { Dialog } from './Dialog'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUp, Clock, MapPin, ChevronDown, Eye, EyeOff, Leaf, Moon, ReceiptText, Sun, UserRound, X } from 'lucide-react'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/fraunces'
import { allergens, cities, diets, passwordMaxLength, signupPasswordMinLength } from '../shared/profile'
import { LiveGenie } from './LiveGenie'
import { Orders } from './Orders'
import { Explore } from './Explore'
import { GroupGuest } from './GroupOrder'
import { OrderingGuide, Welcome } from './Welcome'
import { demoMeals, type DemoMeal } from './demo-meals'
import { Receipt } from './Receipt'
import { useTheme } from './theme'
import accountArt from './assets/twiggy-platter.webp'
import './style.css'
import './finishing.css'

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
  const path = window.location.pathname.replace(/\/$/, '')
  const viewingOrders = path === '/orders'
  const viewingTour = path === '/tour'
  const viewingExplore = path === '/explore'
  const viewingGroup = path === '/group'
  const live = !viewingOrders && !viewingTour && !viewingExplore && !viewingGroup
  const { theme, toggleTheme } = useTheme()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [stage, setStage] = useState<Stage>('empty')
  const [quantity, setQuantity] = useState(1)
  const [draft, setDraft] = useState('')
  const [meal, setMeal] = useState<DemoMeal>(demoMeals[0])
  const [notice, setNotice] = useState('')
  const [accountOpen, setAccountOpen] = useState(path === '/profile')
  const [slipOpen, setSlipOpen] = useState(false)
  const composer = useRef<HTMLTextAreaElement>(null)
  const cartDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!viewingGroup) void api<Profile>('/api/profile').then(setProfile).catch(() => {}) }, [viewingGroup])
  useEffect(() => {
    const dialog = cartDialog.current
    if (slipOpen && dialog && !dialog.open) dialog.showModal()
    if (!slipOpen && dialog?.open) dialog.close()
  }, [slipOpen])
  const total = rupees(quantity * meal.price)
  const doubled = rupees(2 * meal.price)
  const menuName = `${meal.name} (${meal.variant})`

  function doubleQuantity() {
    if (2 * meal.price >= meal.budget) setStage('blocked')
    else setQuantity(2)
  }

  function send() {
    const value = draft.trim()
    if (!value) return
    setDraft('')
    setNotice('')
    const example = demoMeals.find(dish => dish.prompt.toLowerCase() === value.toLowerCase())
    if (example) {
      setMeal(example)
      setStage('preview')
      setQuantity(1)
    } else if (stage === 'preview' && quantity === 1 && /^make it (two|2)[.!]?$/i.test(value)) {
      doubleQuantity()
    } else if (stage === 'preview' && /^yes[.!]?$/i.test(value)) {
      setStage('placed')
    } else {
      setNotice(stage === 'empty' ? 'Try one of the meal examples.' :
        'Use the actions below the order summary to continue.')
    }
  }

  function slip() {
    if (stage === 'placed') return <Receipt totalPaise={quantity * meal.price * 100} status="Sample" lines={[
      { dishId: meal.id, name: menuName, quantity, unitPricePaise: meal.price * 100 },
    ]} />
    return <>
      <div className="slip-header"><ReceiptText size={19} /><h2>Your order slip</h2></div>
      {stage === 'empty' ? <p className="slip-empty">Your picks will show up here.</p> : <>
        <div className="slip-line"><span>{quantity} × {menuName}</span><strong>{total}</strong></div>
        <p className="muted"><Clock size={14} /> About {meal.eta} min</p>
      </>}
      <div className="receipt-total"><span>Total</span><strong aria-live="polite">{stage === 'empty' ? '₹0' : total}</strong></div>
    </>
  }

  if (viewingGroup) return <GroupGuest />

  return <>
    <header className="topbar">
      <div className="top-content">
        <a className="brand" href="/" aria-label="Twiggy Genie home">twiggy<span>✦</span></a>
        <button className="location" onClick={() => setAccountOpen(true)}><MapPin size={16} /><span>{profile?.city ?? 'Bengaluru'}</span><ChevronDown size={14} /></button>
        <nav className="mode-nav" aria-label="Main navigation">
          <a className="mode-link" aria-current={live ? 'page' : undefined} href="/">Live chat</a>
          <a className="mode-link" aria-current={viewingTour ? 'page' : undefined} href="/tour">Guided tour</a>
          {profile && <a className="mode-link" aria-current={viewingExplore ? 'page' : undefined} href="/explore">Explore</a>}
          {profile && <a className="mode-link" aria-current={viewingOrders ? 'page' : undefined} href="/orders">Orders</a>}
        </nav>
        <button className="theme-toggle" type="button" aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={toggleTheme}>
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button className="account-button" onClick={() => setAccountOpen(true)}><UserRound size={17} /><span>{profile ? 'Profile' : 'Sign in'}</span></button>
      </div>
    </header>
    {viewingOrders ? <Orders key={profile ? 'signed-in' : 'guest'} signedIn={!!profile} onSignIn={() => setAccountOpen(true)} />
      : viewingExplore ? <Explore profile={profile} onSignIn={() => setAccountOpen(true)} />
      : live ? <LiveGenie key={profile?.city ?? 'guest'} profile={profile} onSignIn={() => setAccountOpen(true)} /> : <>
    <main className="layout tour-layout">
      <section className="conversation" aria-label="Guided ordering tour">
        <p className="demo-label"><i /> Guided tour · Bengaluru example</p>
        {stage === 'empty' ? <Welcome showGuide onTry={prompt => { setDraft(prompt); composer.current?.focus() }} /> : <div className="thread">
          <h1 className="thread-title">Your next meal</h1>
          <p className="user-message">{meal.prompt}</p>
          <article className="match">
            <p className="muted">{meal.restaurant} · Bengaluru</p>
            <h2>{meal.name} <small>({meal.variant})</small></h2>
            <div className="dish-facts"><strong>{rupees(meal.price)} each</strong><span><Clock size={16} />{meal.eta} min</span><span>Spice {meal.spice}/5</span><span className="veg"><Leaf size={16} />Veg</span></div>
            <p className="safety">{meal.allergens.length ? `Listed allergens: ${meal.allergens.join(', ')}.` : 'No peanut listed.'} Cross-contact is unknown.</p>
          </article>
          <details className="trace"><summary>Sample tool activity</summary><p>search_restaurants · Bengaluru · {meal.label} · under {rupees(meal.budget)}</p><p>add_to_cart · {meal.id} · {quantity} item{quantity === 1 ? '' : 's'}</p><p>preview_order · {total}</p></details>
          <section className="approval" aria-live="polite">
            {stage === 'blocked' ? <>
              <h2>Two would cost {doubled}.</h2><p>Your limit is under {rupees(meal.budget)}. The slip still has one item.</p>
              <button className="primary" onClick={() => { setQuantity(2); setStage('preview') }}>Raise limit to {doubled} and update cart</button>
              <button className="workspace-action" onClick={() => setStage('preview')}>Keep one</button>
            </> : stage === 'placed' ? <>
              <h2>Your sample receipt is ready</h2><p>{quantity} × {meal.name} · {total}</p>
              <button className="workspace-action" onClick={() => { setStage('empty'); setNotice('') }}>Start over</button>
            </> : <>
              <h2>Review your order</h2><p>{quantity} × {meal.name} · {total} · {meal.eta} min</p>
              <button className="primary" onClick={() => setStage('placed')}>Confirm sample order · {total}</button>
              {quantity === 1 && <button className="workspace-action" onClick={doubleQuantity}>Make it two</button>}
            </>}
          </section>
        </div>}
        {notice && <p role="status" className="notice">{notice}</p>}
        <footer className="compose-area">
          <button className="mobile-cart" onClick={() => setSlipOpen(true)}><ReceiptText size={17} /> {stage === 'placed' ? 'View receipt' : 'View order slip'} <strong>{stage === 'empty' ? '₹0' : total}</strong></button>
          <form className="composer" onSubmit={event => { event.preventDefault(); send() }}>
            <textarea ref={composer} aria-label="Message Genie" placeholder="Try a sample request…" rows={1} value={draft} onChange={event => setDraft(event.target.value)}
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
    {stage === 'empty' && <OrderingGuide />}
    <Dialog className="cart-dialog" ref={cartDialog} onClose={() => setSlipOpen(false)}>
      <button className="close" onClick={() => setSlipOpen(false)} aria-label="Close order slip"><X size={21} /></button>
      <div className="slip">{slip()}</div>
    </Dialog>
    </>}
    {accountOpen && <Account profile={profile} onProfile={setProfile} onClose={() => setAccountOpen(false)} />}
  </>
}

function Account({ profile, onProfile, onClose }: { profile: Profile | null; onProfile: (profile: Profile | null) => void; onClose: () => void }) {
  const [signup, setSignup] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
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
      dialog.current?.close()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Please try again.')
    } finally { setBusy(false) }
  }

  return <Dialog ref={dialog} className="account-dialog" aria-labelledby="account-title" onClose={onClose} dismissDisabled={busy}>
    <div className="account-layout">
    <div className="account-art" aria-hidden="true">
      <span>twiggy<span>✦</span></span>
      <img src={accountArt} alt="" width={760} height={760} />
    </div>
    <section className="account-content">
    <button className="close" type="button" aria-label="Close account" disabled={busy} onClick={() => dialog.current?.close()}><X size={21} /></button>
    <h2 id="account-title">{profile ? 'Delivery profile' : signup ? 'Create an account' : 'Sign in'}</h2>
    <p className="account-intro">{profile ? 'Manage the preferences Genie uses when finding meals.' : signup ? 'Set your delivery and food preferences in one place.' : 'Open your live cart and saved delivery preferences.'}</p>
    <form onSubmit={save}>
      {!profile && <>
        <label>Email <input type="email" name="email" autoComplete="email" placeholder="you@example.com" required /></label>
        <div><label htmlFor="account-password">Password</label>
          <div className="password-field">
            <input id="account-password" type={showPassword ? 'text' : 'password'} name="password" autoComplete={signup ? 'new-password' : 'current-password'}
              minLength={signup ? signupPasswordMinLength : undefined} maxLength={passwordMaxLength} required />
            <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>
              {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          {signup && <p className="account-hint">Use at least {signupPasswordMinLength} characters.</p>}
        </div>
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
    {profile ? <button className="workspace-action action-danger" disabled={busy} onClick={async () => {
      setBusy(true)
      try { await api('/api/auth/logout', 'POST'); onProfile(null); dialog.current?.close() }
      catch { setError('Could not sign out. Try again.'); setBusy(false) }
    }}>Sign out</button> : <button className="workspace-action" disabled={busy} onClick={() => { setSignup(!signup); setError(''); setShowPassword(false) }}>{signup ? 'Already have an account? Sign in' : 'Create an account'}</button>}
    </section>
    </div>
  </Dialog>
}

createRoot(document.getElementById('root')!).render(<App />)
