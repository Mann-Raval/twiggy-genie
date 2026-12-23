import { ArrowDown, ArrowUpRight, Clock, Leaf, Wallet } from 'lucide-react'
import plateImage from './assets/masala-dosa.webp'

export const samplePrompt = 'Order something spicy under ₹300 in 30 minutes. Vegetarian, no peanuts.'

export function Welcome({ onTry, disabled, showGuide }: { onTry: () => void; disabled?: boolean; showGuide?: boolean }) {
  return <section className="welcome welcome-feature">
    <div className="welcome-copy">
      <h1>What sounds <em>good?</em></h1>
      <p>Tell Genie what you’re craving.</p>
      <button className="suggestion" disabled={disabled} onClick={onTry}>{samplePrompt}<span><ArrowUpRight size={19} /></span></button>
      {showGuide && <a className="guide-link" href="#ordering-guide">How ordering works <ArrowDown size={15} /></a>}
    </div>
    <div className="plate-scene" aria-hidden="true">
      <div className="plate-depth">
        <div className="plate-orbit" />
        <img src={plateImage} alt="" width="760" height="760" fetchPriority="high" />
      </div>
    </div>
  </section>
}

export function OrderingGuide() {
  return <section id="ordering-guide" className="ordering-guide" aria-labelledby="ordering-guide-title">
    <h2 id="ordering-guide-title">From craving to checkout</h2>
    <div className="guide-steps">
      <article><Leaf aria-hidden="true" /><h3>Say what you like</h3><p>Include your diet, spice level, or ingredients to avoid.</p></article>
      <article><Clock aria-hidden="true" /><h3>Find a meal that fits</h3><p>Genie checks the menu, your budget, and the delivery estimate.</p></article>
      <article><Wallet aria-hidden="true" /><h3>Review and confirm</h3><p>See the items and total before approving the order.</p></article>
    </div>
  </section>
}
