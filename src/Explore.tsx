import { Clock, Search, SlidersHorizontal, Star, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ChatEvent } from '../shared/chat'
import { formatRupees as money } from './Receipt'
import platter from './assets/twiggy-platter.webp'

type Dish = { id: string; name: string; pricePaise: number; etaMinutes: number; spiceLevel: number; eligible?: boolean }
type Restaurant = { id: string; name: string; cuisine: string; rating: number; etaMinutes: number; matchingDishes: Dish[] }
const cuisines = ['South Indian', 'North Indian', 'Chinese', 'Street Food', 'Healthy', 'Desserts']

export function Explore({ profile, onSignIn }: { profile: { city: string; budget: number } | null; onSignIn: () => void }) {
  const [results, setResults] = useState<Restaurant[]>([])
  const [filters, setFilters] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Restaurant | null>(null)
  const [menu, setMenu] = useState<Dish[] | null>(null)
  const [menuError, setMenuError] = useState('')
  const [adding, setAdding] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const city = profile?.city

  useEffect(() => {
    if (!city) return
    const controller = new AbortController()
    setLoading(true)
    setError('')
    void fetch(`/api/restaurants?limit=20&${filters}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Couldn’t load restaurants. Try again.')
      const data = await response.json()
      if (!controller.signal.aborted) setResults(data.restaurants)
    }).catch(error => { if (!controller.signal.aborted) setError(error.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [city, filters])

  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    setMenu(null)
    setMenuError('')
    if (!dialog.current?.open) dialog.current?.showModal()
    void fetch(`/api/restaurants/${selected.id}/menu`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Couldn’t load that menu.')
      const data = await response.json()
      if (!controller.signal.aborted) setMenu((data.dishes as Dish[]).filter(dish => dish.eligible && dish.pricePaise <= (profile?.budget ?? 0) * 100))
    }).catch(error => { if (!controller.signal.aborted) setMenuError(error.message) })
    return () => controller.abort()
  }, [selected, profile?.budget])

  async function add(venue: Restaurant, dish: Dish) {
    if (adding) return
    setAdding(true)
    setMenuError('')
    setError('')
    try {
      const response = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'selection', dishId: dish.id, restaurantId: venue.id }) })
      if (!response.ok) throw new Error('Couldn’t open the cart. Try again.')
      const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line) as ChatEvent)
      const failure = events.find(event => event.type === 'error')
      if (failure?.type === 'error') throw new Error(failure.text)
      if (!events.some(event => event.type === 'complete')) throw new Error('The connection closed. Check your cart before trying again.')
      window.location.assign('/')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Couldn’t open the cart.'
      if (selected) setMenuError(message)
      else setError(message)
      setAdding(false)
    }
  }

  return <main className="explore-page">
    <header className="explore-intro"><div><h1>Explore the menu</h1>
      <p>{city ? `Browse open restaurants in ${city} using your saved dietary and allergen preferences.` : 'Sign in to explore dishes that fit your delivery profile.'}</p>
      {!profile && <button className="primary" type="button" onClick={onSignIn}>Sign in to explore</button>}
    </div><img src={platter} alt="" width="180" height="180" /></header>
    {profile && <>
      <form className="explore-filters" onSubmit={event => {
        event.preventDefault()
        const params = new URLSearchParams()
        for (const [name, value] of new FormData(event.currentTarget)) if (typeof value === 'string' && value.trim()) params.set(name, value.trim())
        setFilters(params.toString())
      }}>
        <label className="explore-query">Dish or restaurant<input name="query" type="search" maxLength={120} placeholder="Lemon rice, biryani, or a restaurant" /></label>
        <label>Cuisine<select name="cuisine"><option value="">All cuisines</option>{cuisines.map(cuisine => <option key={cuisine}>{cuisine}</option>)}</select></label>
        <label>Max dish price (₹)<input name="maxTotal" type="number" min="1" max="100000" step="0.01" placeholder="Any" /></label>
        <label>Max ETA (min)<input name="maxEta" type="number" min="1" max="300" placeholder="Any" /></label>
        <label>Spice<select name="minSpice"><option value="">Any level</option><option value="3">3/5 or above</option><option value="4">4/5 or above</option></select></label>
        <div className="explore-actions"><button className="primary" type="submit"><Search size={16} aria-hidden="true" /> Find dishes</button>
          <button className="workspace-action" type="reset" onClick={() => setFilters('')}><SlidersHorizontal size={15} aria-hidden="true" /> Reset filters</button></div>
      </form>
      {error && <p className="notice" role="alert">{error}</p>}
      {loading ? <p role="status">Finding dishes…</p> : !error && <p role="status" className="muted explore-count">{results.length ? `${results.length} ${results.length === 1 ? 'restaurant' : 'restaurants'}` : 'No matches. Try changing a search filter.'}</p>}
      {!loading && <div className="explore-grid">{results.map(venue => <article className="explore-venue" key={venue.id}>
        <p className="explore-cuisine">{venue.cuisine}</p>
        <h2>{venue.name}</h2>
        <p className="explore-meta"><span><Star size={14} aria-hidden="true" /> {venue.rating.toFixed(1)}</span><span><Clock size={14} aria-hidden="true" /> From {venue.etaMinutes} min</span></p>
        {venue.matchingDishes.slice(0, 2).map(dish => <div key={dish.id} className="explore-dish">
          <div><strong>{dish.name}</strong><p>{money(dish.pricePaise)} · {dish.etaMinutes} min</p></div>
          <button type="button" className="workspace-action" disabled={adding} aria-label={`Add ${dish.name} from ${venue.name}`} onClick={() => void add(venue, dish)}>Add</button>
        </div>)}
        <button className="workspace-action" type="button" disabled={adding} onClick={() => setSelected(venue)}>View menu<span className="sr-only"> from {venue.name}</span></button>
      </article>)}</div>}
    </>}
    <dialog ref={dialog} className="assistant-dialog explore-menu" aria-labelledby="explore-menu-title" onClose={() => setSelected(null)} onCancel={event => { if (adding) event.preventDefault() }}>
      <button className="close" type="button" aria-label="Close menu" disabled={adding} onClick={() => dialog.current?.close()}><X size={20} /></button>
      <h2 id="explore-menu-title">{selected?.name}</h2>
      {menuError ? <p role="alert" className="notice">{menuError}</p> : menu === null && <p role="status">Loading menu…</p>}
      {menu?.length === 0 && <p>No dishes fit your profile and budget at this restaurant.</p>}
      {menu?.map(dish => <div key={dish.id} className="explore-dish">
        <div><strong>{dish.name}</strong><p>{money(dish.pricePaise)} · {dish.etaMinutes} min · Spice {dish.spiceLevel}/5</p></div>
        {selected && <button className="workspace-action" type="button" disabled={adding} aria-label={`Add ${dish.name}`} onClick={() => void add(selected, dish)}>Add</button>}
      </div>)}
    </dialog>
  </main>
}
