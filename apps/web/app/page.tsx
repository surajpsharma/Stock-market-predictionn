const modules = [
  ["Market overview", "NSE / BSE instruments and market regime", "Planned"],
  ["Options research", "NIFTY, BANKNIFTY, FINNIFTY, SENSEX and stock options", "Paper only"],
  ["ML intelligence", "Validated probabilities and model history", "Planned"],
  ["Paper portfolio", "Simulated orders, positions, charges and P&L", "Paper only"],
];

export default function Home() {
  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">B</span><span>BharatTrader <b>AI</b></span></div>
        <span className="mode">PAPER TRADING ONLY</span>
      </header>
      <section className="hero">
        <p className="eyebrow">INDIAN MARKET INTELLIGENCE</p>
        <h1>Research with data.<br /><em>Trade in simulation.</em></h1>
        <p className="intro">A research workspace for Indian equities, indices, derivatives and long CE/PE options — powered by market data, transparent risk checks and machine learning.</p>
        <div className="hero-actions"><span className="primary">Foundation initialized</span><span className="secondary">Live orders disabled</span></div>
      </section>
      <section className="grid">
        {modules.map(([title, description, status], index) => (
          <article className="module" key={title}>
            <div className="module-head"><span className="number">0{index + 1}</span><span className="status">{status}</span></div>
            <h2>{title}</h2><p>{description}</p>
          </article>
        ))}
      </section>
      <footer><span>BHARATTRADER AI · FOUNDATION BUILD</span><span>Market data integration pending secure backend configuration</span></footer>
    </main>
  );
}
