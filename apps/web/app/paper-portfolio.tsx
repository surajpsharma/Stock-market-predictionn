"use client";

import { useEffect, useMemo, useState } from "react";

type PaperTrade = {
  id: string;
  symbol: string;
  quantity: number;
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  markPrice: number;
  status: "open" | "closed";
  openedAt: string;
  closedAt?: string;
  exitPrice?: number;
};

const STORAGE_KEY = "bharattrader-paper-portfolio-v1";
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const number = (value: string) => value.trim() ? Number(value) : Number.NaN;

export default function PaperPortfolio() {
  const [capital, setCapital] = useState("100000");
  const [symbol, setSymbol] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [trades, setTrades] = useState<PaperTrade[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as { capital?: string; trades?: PaperTrade[] };
        if (typeof saved.capital === "string") setCapital(saved.capital);
        if (Array.isArray(saved.trades)) setTrades(saved.trades);
      }
    } catch {
      setMessage("Saved paper portfolio could not be read. Check browser storage.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ capital, trades }));
    } catch {
      setMessage("Browser storage is unavailable; changes may not persist after refresh.");
    }
  }, [capital, trades, loaded]);

  const summary = useMemo(() => {
    const virtualCapital = number(capital);
    const open = trades.filter((trade) => trade.status === "open");
    const closed = trades.filter((trade) => trade.status === "closed");
    const invested = open.reduce((sum, trade) => sum + trade.entryPrice * trade.quantity, 0);
    const unrealized = open.reduce((sum, trade) => sum + (trade.markPrice - trade.entryPrice) * trade.quantity, 0);
    const realized = closed.reduce((sum, trade) => sum + ((trade.exitPrice ?? trade.entryPrice) - trade.entryPrice) * trade.quantity, 0);
    const stopAlerts = open.filter((trade) => trade.markPrice <= trade.stopLoss).length;
    const targetAlerts = open.filter((trade) => trade.markPrice >= trade.targetPrice).length;
    return {
      validCapital: Number.isFinite(virtualCapital) && virtualCapital > 0,
      virtualCapital, openCount: open.length, closedCount: closed.length, invested,
      // Realized P&L changes the cash balance after a paper position is closed.
      available: virtualCapital + realized - invested, unrealized, realized,
      equity: virtualCapital + realized + unrealized, stopAlerts, targetAlerts,
    };
  }, [capital, trades]);

  function addTrade() {
    setMessage("");
    const qty = number(quantity), buy = number(entry), sl = number(stop), tp = number(target);
    const ticker = symbol.trim().toUpperCase();
    if (!ticker || !Number.isInteger(qty) || qty < 1 || ![buy, sl, tp].every((v) => Number.isFinite(v) && v > 0) || sl >= buy || tp <= buy) {
      setMessage("Valid symbol, whole-share quantity, positive prices, stop below entry and target above entry required.");
      return;
    }
    if (!summary.validCapital || buy * qty > summary.available) {
      setMessage("Insufficient virtual cash. Increase virtual capital or reduce quantity.");
      return;
    }
    const trade: PaperTrade = {
      id: `paper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      symbol: ticker, quantity: qty, entryPrice: buy, stopLoss: sl, targetPrice: tp,
      markPrice: buy, status: "open", openedAt: new Date().toISOString(),
    };
    setTrades((current) => [trade, ...current]);
    setMessage(`Paper position opened for ${ticker}. No broker order was sent.`);
    setSymbol(""); setEntry(""); setStop(""); setTarget(""); setQuantity("1");
  }

  function updateMark(id: string, value: string) {
    const price = number(value);
    if (!Number.isFinite(price) || price <= 0) return;
    setTrades((current) => current.map((trade) => trade.id === id && trade.status === "open" ? { ...trade, markPrice: price } : trade));
  }

  function closeTrade(id: string) {
    setTrades((current) => current.map((trade) => {
      if (trade.id !== id || trade.status !== "open") return trade;
      return { ...trade, status: "closed", exitPrice: trade.markPrice, closedAt: new Date().toISOString() };
    }));
    setMessage("Paper position closed at its manually entered mark price.");
  }

  function clearHistory() {
    if (!window.confirm("Delete all paper portfolio trades from this browser? This cannot be undone.")) return;
    setTrades([]);
    setMessage("Paper trade history cleared.");
  }

  return (
    <section className="scanner-results" aria-label="Paper portfolio simulator">
      <h2>Paper Portfolio Simulator</h2>
      <p className="notice">Simulation only. Prices are entered manually; this module does not fetch live LTP, save to a server, or send orders to Angel One. Data is stored in this browser only.</p>
      <div className="scanner-filters">
        <label>Virtual starting capital (₹)<input type="number" min="1" step="1000" value={capital} onChange={(event) => setCapital(event.target.value)} /></label>
      </div>
      <div className="scanner-movers-grid">
        <div className="scanner-mover"><span>Available virtual cash</span><strong>{summary.validCapital ? money.format(summary.available) : "Invalid capital"}</strong></div>
        <div className="scanner-mover"><span>Open positions</span><strong>{summary.openCount}</strong></div>
        <div className="scanner-mover"><span>Unrealized P&amp;L</span><strong className={summary.unrealized >= 0 ? "positive" : "negative"}>{money.format(summary.unrealized)}</strong></div>
        <div className="scanner-mover"><span>Realized P&amp;L</span><strong className={summary.realized >= 0 ? "positive" : "negative"}>{money.format(summary.realized)}</strong></div>
        <div className="scanner-mover"><span>Portfolio equity</span><strong>{summary.validCapital ? money.format(summary.equity) : "—"}</strong></div>
        <div className="scanner-mover"><span>Closed positions</span><strong>{summary.closedCount}</strong></div>
        <div className="scanner-mover"><span>Stop-loss alerts</span><strong className={summary.stopAlerts ? "negative" : ""}>{summary.stopAlerts}</strong></div>
        <div className="scanner-mover"><span>Target alerts</span><strong className={summary.targetAlerts ? "positive" : ""}>{summary.targetAlerts}</strong></div>
      </div>
      <h3>Open a virtual position</h3>
      <div className="scanner-filters">
        <label>Symbol<input value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="e.g. RELIANCE" /></label>
        <label>Quantity (shares)<input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
        <label>Entry price (₹)<input type="number" min="0.01" step="0.05" value={entry} onChange={(event) => setEntry(event.target.value)} /></label>
        <label>Stop-loss (₹)<input type="number" min="0.01" step="0.05" value={stop} onChange={(event) => setStop(event.target.value)} /></label>
        <label>Target (₹)<input type="number" min="0.01" step="0.05" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
      </div>
      <button className="primary-button" type="button" onClick={addTrade}>Open paper position</button>
      {message && <p className="notice" role="status">{message}</p>}
      <h3>Exit monitor</h3>
      <p className="symbol">Stop-loss and target levels are checked against each manually updated mark price. Alerts never close a position automatically.</p>
      {summary.stopAlerts + summary.targetAlerts > 0 && <p className="notice" role="alert">{summary.stopAlerts} stop-loss level alert(s) and {summary.targetAlerts} target level alert(s) need your review.</p>}
      <h3>Trade book</h3>
      {trades.length === 0 ? <p className="notice">No paper trades yet. Add a virtual position above to start the journal.</p> : (
        <div className="market-table-wrap">
          <table className="market-table">
            <thead><tr><th>Symbol</th><th>Qty</th><th>Entry</th><th>Stop</th><th>Target</th><th>Manual mark / Exit</th><th>P&amp;L</th><th>Status / Action</th></tr></thead>
            <tbody>{trades.map((trade) => {
              const current = trade.status === "open" ? trade.markPrice : (trade.exitPrice ?? trade.entryPrice);
              const pnl = (current - trade.entryPrice) * trade.quantity;
              const stopHit = trade.status === "open" && trade.markPrice <= trade.stopLoss;
              const targetHit = trade.status === "open" && trade.markPrice >= trade.targetPrice;
              return <tr key={trade.id}>
                <td><strong>{trade.symbol}</strong><small>{new Date(trade.openedAt).toLocaleString("en-IN")}</small></td>
                <td>{trade.quantity}</td><td>{money.format(trade.entryPrice)}</td><td>{money.format(trade.stopLoss)}</td><td>{money.format(trade.targetPrice)}</td>
                <td>{trade.status === "open" ? <input aria-label={`${trade.symbol} manual mark price`} type="number" min="0.01" step="0.05" value={trade.markPrice} onChange={(event) => updateMark(trade.id, event.target.value)} /> : money.format(current)}</td>
                <td className={pnl >= 0 ? "positive" : "negative"}>{money.format(pnl)}</td>
                <td>{trade.status === "closed" ? <span>Closed</span> : <><span className={stopHit || targetHit ? "scanner-freshness closed" : "scanner-freshness fresh"}>{stopHit ? "STOP LEVEL" : targetHit ? "TARGET LEVEL" : "OPEN"}</span><button className="secondary-button" type="button" onClick={() => closeTrade(trade.id)}>Close at mark</button></>}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}
      <div className="scanner-actions"><button className="secondary-button" type="button" onClick={clearHistory} disabled={trades.length === 0}>Clear paper history</button></div>
      <p className="symbol">P&amp;L excludes brokerage, taxes, slippage, dividends and corporate actions. Stop/target alerts require manual mark updates; positions do not auto-close. Refresh and browser data clearing may affect this local journal.</p>
    </section>
  );
}
