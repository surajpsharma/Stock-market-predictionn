"use client";

import { useEffect, useState } from "react";
import { errorText, fetchQuotes, money } from "./data";
import { cashFree, marketOpen, type Position } from "./engine";
import { quotes } from "./monitor";
import { closePosition, loadBook, loadLimits, onChange } from "./store";

const when = (v: string) => new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

export default function Portfolio() {
  const [book, setBook] = useState<Position[] | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    const load = () => loadBook().then((b) => { if (active) setBook(b); }).catch((reason) => setMessage(errorText(reason)));
    void load();
    const off = onChange(() => void load());
    return () => { active = false; off(); };
  }, []);

  async function close(t: Position) {
    setMessage("");
    try {
      if (!marketOpen()) throw new Error("The market is closed, so the position cannot be closed now.");
      const price = (await fetchQuotes([t.symbolToken])).get(t.symbolToken)?.ltp;
      if (!price) throw new Error("No live price received.");
      await closePosition(t.id, price);
    } catch (reason) {
      setMessage(errorText(reason));
    }
  }

  if (!book) return <p className="notice">{message || "Loading…"}</p>;
  const limits = loadLimits();
  const price = (t: Position) => t.status === "closed" ? t.exitPrice! : quotes.get(t.symbolToken)?.ltp ?? t.markPrice;
  const pnl = (t: Position) => (price(t) - t.entryPrice) * t.quantity;
  const sum = (status: Position["status"]) => book.filter((t) => t.status === status).reduce((s, t) => s + pnl(t), 0);
  return (
    <section className="module scanner-panel" aria-label="Paper broker">
      <p className="notice">Paper only. Prices update every 10 seconds and a position closes by itself at stop, target or 15:15, <strong>while this site is open</strong>. P&amp;L excludes brokerage and tax.</p>
      <div className="scanner-movers-grid">
        <div className="scanner-mover"><span>Cash</span><strong>{money.format(cashFree(limits, book))}</strong></div>
        <div className="scanner-mover"><span>Open P&amp;L</span><strong>{money.format(sum("open"))}</strong></div>
        <div className="scanner-mover"><span>Realized P&amp;L</span><strong>{money.format(sum("closed"))}</strong></div>
      </div>
      {message && <p className="notice error">{message}</p>}
      {!book.length ? <p className="notice">No paper trades yet.</p> : <div className="market-table-wrap"><table className="market-table">
        <thead><tr><th>Stock</th><th>Qty</th><th>Entry</th><th>Stop</th><th>Target</th><th>Price / Exit</th><th>P&amp;L</th><th></th></tr></thead>
        <tbody>{book.map((t) => <tr key={t.id}>
          <td><strong>{t.symbol}</strong><span className="symbol">{when(t.openedAt)}</span></td><td>{t.quantity}</td>
          <td>{money.format(t.entryPrice)}</td><td>{money.format(t.stopLoss)}</td><td>{money.format(t.targetPrice)}</td>
          <td>{money.format(price(t))}</td><td className={pnl(t) >= 0 ? "positive" : "negative"}>{money.format(pnl(t))}</td>
          <td>{t.status === "open" ? <button type="button" className="refresh-btn" onClick={() => void close(t)}>Close</button> : "Closed"}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  );
}
