"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@supabase/supabase-js";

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
  symbolToken?: string;
  exchange?: string;
  lastQuoteAt?: string;
};

type Instrument = { exchange: string; symbol: string; segment: string; symbol_token: string | number };

let authClient: ReturnType<typeof createClient> | null = null;
function getAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase authentication is not configured.");
  if (!authClient) authClient = createClient(url, key);
  return authClient;
}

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
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notificationStatus, setNotificationStatus] = useState("Browser alerts are optional and currently off.");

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

  async function addTrade() {
    setMessage("");
    const qty = number(quantity), buy = number(entry), sl = number(stop), tp = number(target);
    const ticker = symbol.trim().toUpperCase();
    if (!ticker || !Number.isInteger(qty) || qty < 1 || ![buy, sl, tp].every((v) => Number.isFinite(v) && v > 0) || sl >= buy || tp <= buy) {
      setMessage("Enter an NSE equity symbol, whole-share quantity, positive prices, stop below entry and target above entry.");
      return;
    }
    if (!summary.validCapital || buy * qty > summary.available) {
      setMessage("Insufficient virtual cash. Increase virtual capital or reduce quantity.");
      return;
    }
    setSaving(true);
    try {
      const params = new URLSearchParams({ q: ticker, exchange: "NSE", segment: "equity", limit: "20" });
      const response = await fetch(`/api/instruments?${params}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not resolve the NSE instrument.");
      const candidates = (result.instruments ?? []) as Instrument[];
      const instrument = candidates.find((item) => item.exchange === "NSE" && item.segment === "equity" && item.symbol.toUpperCase() === ticker)
        ?? candidates.find((item) => item.exchange === "NSE" && item.segment === "equity" && item.symbol.toUpperCase() === `${ticker}-EQ`);
      if (!instrument) throw new Error("Exact NSE equity contract not found. Try its exchange symbol, e.g. RELIANCE-EQ.");
      const trade: PaperTrade = {
        id: `paper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        symbol: instrument.symbol, symbolToken: String(instrument.symbol_token), exchange: instrument.exchange,
        quantity: qty, entryPrice: buy, stopLoss: sl, targetPrice: tp,
        markPrice: buy, status: "open", openedAt: new Date().toISOString(),
      };
      setTrades((current) => [trade, ...current]);
      setMessage(`Paper position opened for ${instrument.symbol}. Angel One token linked for read-only quote refresh; no order was sent.`);
      setSymbol(""); setEntry(""); setStop(""); setTarget(""); setQuantity("1");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not open the paper position.");
    } finally {
      setSaving(false);
    }
  }

  async function enableBrowserAlerts() {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotificationStatus("This browser does not support desktop notifications.");
      return;
    }
    try {
      const permission = await window.Notification.requestPermission();
      setNotificationStatus(permission === "granted"
        ? "Browser alerts enabled for newly crossed stop/target levels."
        : permission === "denied"
          ? "Browser alerts are blocked in browser settings."
          : "Browser alert permission was not granted.");
    } catch {
      setNotificationStatus("Could not request browser notification permission.");
    }
  }

  async function refreshPrices() {
    setMessage("");
    const openTrades = trades.filter((trade) => trade.status === "open" && trade.symbolToken && trade.exchange);
    const tokens = [...new Set(openTrades.map((trade) => trade.symbolToken as string))];
    if (!tokens.length) {
      setMessage("No open positions have an Angel One token. Add a new NSE equity paper position first.");
      return;
    }
    if (tokens.length > 50) {
      setMessage("Refresh supports up to 50 unique open instruments per request. Close or split the paper watchlist.");
      return;
    }
    setRefreshing(true);
    try {
      const { data, error: authError } = await getAuthClient().auth.getSession();
      const accessToken = data.session?.access_token;
      if (authError || !accessToken) throw new Error("Please sign in again before refreshing Angel One quotes.");
      const exchangeTokens: Record<string, string[]> = {};
      for (const trade of openTrades) {
        const exchange = (trade.exchange ?? "NSE").toUpperCase();
        exchangeTokens[exchange] ??= [];
        if (trade.symbolToken && !exchangeTokens[exchange].includes(trade.symbolToken)) exchangeTokens[exchange].push(trade.symbolToken);
      }
      const response = await fetch("/api/angel-one/market-data", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "quote", mode: "LTP", exchangeTokens }),
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Angel One quote refresh failed.");
      const fetched = result.data?.fetched;
      if (!Array.isArray(fetched)) throw new Error("Angel One returned an unexpected quote response.");
      const quoteMap = new Map<string, number>();
      for (const quote of fetched as Array<Record<string, unknown>>) {
        const quoteExchange = String(quote.exchange ?? "").toUpperCase();
        const token = String(quote.symbolToken ?? "");
        const ltp = Number(quote.ltp);
        if (quoteExchange && token && Number.isFinite(ltp) && ltp > 0) quoteMap.set(`${quoteExchange}:${token}`, ltp);
      }
      const fetchedAt = typeof result.fetchedAt === "string" ? result.fetchedAt : new Date().toISOString();
      const matchedTrades = openTrades.filter((trade) =>
        quoteMap.has(`${trade.exchange?.toUpperCase()}:${trade.symbolToken}`)
      );
      const crossed = matchedTrades.flatMap((trade) => {
        const ltp = quoteMap.get(`${trade.exchange?.toUpperCase()}:${trade.symbolToken}`);
        if (ltp === undefined) return [];
        const stopCrossed = trade.markPrice > trade.stopLoss && ltp <= trade.stopLoss;
        const targetCrossed = trade.markPrice < trade.targetPrice && ltp >= trade.targetPrice;
        return stopCrossed ? [{ trade, level: "stop-loss", ltp }]
          : targetCrossed ? [{ trade, level: "target", ltp }] : [];
      });
      setTrades((current) => current.map((trade) => {
        if (trade.status !== "open" || !trade.symbolToken || !trade.exchange) return trade;
        const ltp = quoteMap.get(`${trade.exchange.toUpperCase()}:${trade.symbolToken}`);
        if (ltp === undefined) return trade;
        return { ...trade, markPrice: ltp, lastQuoteAt: fetchedAt };
      }));
      if (crossed.length && typeof window !== "undefined" && "Notification" in window && window.Notification.permission === "granted") {
        crossed.forEach(({ trade, level, ltp }) => new window.Notification(`BharatTrader · ${level} level`, {
          body: `${trade.symbol}: LTP ₹${ltp.toFixed(2)} crossed your ${level} level. Review the paper position; it was not auto-closed.`,
          tag: `bharattrader-${trade.id}-${level}`,
        }));
      }
      setMessage(matchedTrades.length
        ? `Refreshed ${matchedTrades.length} paper position(s) from Angel One LTP. ${crossed.length} new level crossing(s); review them manually. No position was auto-closed.`
        : "Angel One did not return a fresh quote for the open instruments. Existing marks were kept.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Angel One quote refresh failed.");
    } finally {
      setRefreshing(false);
    }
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
    setMessage("Paper position closed at its current paper mark price.");
  }

  function clearHistory() {
    if (!window.confirm("Delete all paper portfolio trades from this browser? This cannot be undone.")) return;
    setTrades([]);
    setMessage("Paper trade history cleared.");
  }

  return (
    <section className="scanner-results" aria-label="Paper portfolio simulator">
      <h2>Paper Portfolio Simulator</h2>
      <p className="notice">Paper trading only. Use Refresh Angel One LTP for read-only quotes; manual marks remain available. No orders are sent. Trade history stays in this browser only.</p>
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
        <label>NSE equity symbol<input value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="e.g. RELIANCE-EQ" /></label>
        <label>Quantity (shares)<input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
        <label>Entry price (₹)<input type="number" min="0.01" step="0.05" value={entry} onChange={(event) => setEntry(event.target.value)} /></label>
        <label>Stop-loss (₹)<input type="number" min="0.01" step="0.05" value={stop} onChange={(event) => setStop(event.target.value)} /></label>
        <label>Target (₹)<input type="number" min="0.01" step="0.05" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
      </div>
      <button className="primary-button" type="button" onClick={addTrade} disabled={saving}>{saving ? "Resolving NSE instrument…" : "Open paper position"}</button>
      {message && <p className="notice" role="status">{message}</p>}
      <h3>Exit monitor</h3>
      <p className="symbol">Refresh Angel One LTP to update open marks and trigger stop/target alerts. You can still edit a mark manually. Alerts never close a position automatically.</p>
      <button className="secondary-button" type="button" onClick={refreshPrices} disabled={refreshing || summary.openCount === 0}>{refreshing ? "Refreshing Angel One…" : "Refresh Angel One LTP"}</button>
      <div className="scanner-actions">
        <button className="secondary-button" type="button" onClick={enableBrowserAlerts} disabled={notificationStatus.startsWith("Browser alerts enabled")}>Enable browser stop/target alerts</button>
        <span className="symbol" role="status">{notificationStatus}</span>
      </div>
      {summary.stopAlerts + summary.targetAlerts > 0 && <p className="notice" role="alert">{summary.stopAlerts} stop-loss level alert(s) and {summary.targetAlerts} target level alert(s) need your review.</p>}
      <h3>Trade book</h3>
      {trades.length === 0 ? <p className="notice">No paper trades yet. Add a virtual position above to start the journal.</p> : (
        <div className="market-table-wrap">
          <table className="market-table">
            <thead><tr><th>Symbol</th><th>Qty</th><th>Entry</th><th>Stop</th><th>Target</th><th>LTP / Manual mark / Exit</th><th>P&amp;L</th><th>Status / Action</th></tr></thead>
            <tbody>{trades.map((trade) => {
              const current = trade.status === "open" ? trade.markPrice : (trade.exitPrice ?? trade.entryPrice);
              const pnl = (current - trade.entryPrice) * trade.quantity;
              const stopHit = trade.status === "open" && trade.markPrice <= trade.stopLoss;
              const targetHit = trade.status === "open" && trade.markPrice >= trade.targetPrice;
              return <tr key={trade.id}>
                <td><strong>{trade.symbol}</strong><small>{new Date(trade.openedAt).toLocaleString("en-IN")}</small>{trade.lastQuoteAt && <small>Angel One LTP · {new Date(trade.lastQuoteAt).toLocaleTimeString("en-IN")}</small>}</td>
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
