export default function Landing({ onSignIn }: { onSignIn: () => void }) {
  return <div className="landing">
    <header className="landing-header">
      <a className="landing-brand" href="#top"><span className="brand-mark">R</span> Routify<span>.</span></a>
      <nav aria-label="Main navigation"><a href="#features">Features</a><a href="#how-it-works">How it works</a><button onClick={onSignIn}>Admin sign in <span>↗</span></button></nav>
    </header>
    <main id="top">
      <section className="landing-hero">
        <div><p className="landing-kicker"><span /> MADE FOR THE ROAD AHEAD</p><h1>A better day starts with a <em>better route.</em></h1><p className="landing-intro">From the first parcel to the last delivery, Routify helps independent couriers plan smarter, stay organised, and keep moving.</p><div className="landing-actions"><a href="#features">Explore Routify <span>↗</span></a><a className="landing-secondary" href="#how-it-works">See how it works ↓</a></div><p className="landing-note">Built for couriers. Designed for the everyday.</p></div>
        <div className="landing-art" aria-hidden="true"><div className="art-grid" /><div className="art-route"><span className="route-dot one">A</span><span className="route-line" /><span className="route-dot two">B</span><span className="route-dot three">✓</span></div><div className="art-card"><span className="art-card-icon">↗</span><div><small>YOUR DAY, SIMPLIFIED</small><strong>More deliveries.<br />Less running around.</strong></div></div><div className="art-label">MADE TO MOVE <span>●</span></div></div>
      </section>
      <section className="landing-features" id="features"><div className="landing-section-heading"><p className="landing-kicker">THE TOOLS FOR YOUR DAY</p><h2>Everything in its<br /><em>right place.</em></h2><p>Less time managing your work. More time getting it done.</p></div><div className="landing-feature-grid"><article><span>01 / PLAN</span><div>↗</div><h3>Find your flow</h3><p>Bring your stops together and turn a busy delivery list into a practical route.</p></article><article><span>02 / DELIVER</span><div>◎</div><h3>Stay on track</h3><p>Keep your deliveries, navigation, and proof of delivery close at hand.</p></article><article><span>03 / WRAP UP</span><div>▤</div><h3>Close the day well</h3><p>Keep a clear record of your work and get your reports when you need them.</p></article></div></section>
      <section className="landing-bottom" id="how-it-works"><p className="landing-kicker">READY FOR THE ROAD</p><h2>Good routes.<br /><em>Better days.</em></h2><p>Plan your stops, make your deliveries, and let Routify help with the details.</p><button onClick={onSignIn}>Admin sign in ↗</button></section>
    </main><footer className="landing-footer"><strong>Routify.</strong><span>Made for the road ahead.</span><div><a href="/privacy/">Privacy</a><a href="/support/">Support</a></div></footer>
  </div>;
}
