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
type SavedPortfolio = { capital?: string; trades?: PaperTrade[] };
type CloudTrade = Record<string, unknown>;

let authClient: ReturnType<typeof createClient<any>> | null = null;
function getAuthClient(): ReturnType<typeof createClient<any>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase authentication is not configured.");
  if (!authClient) authClient = createClient<any>(url, key);
  return authClient;
}

const LEGACY_STORAGE_KEY = "bharattrader-paper-portfolio-v1";
const STORAGE_KEY = "bharattrader-paper-portfolio-v2";
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const number = (value: string) => value.trim() ? Number(value) : Number.NaN;

function userStorageKey(userId: string) {
  return `${STORAGE_KEY}:${userId}`;
}

function isValidTrade(value: unknown): value is PaperTrade {
  if (!value || typeof value !== "object") return false;
  const trade = value as Partial<PaperTrade>;
  return typeof trade.id === "string" && trade.id.length > 0 &&
    typeof trade.symbol === "string" && trade.symbol.length > 0 &&
    Number.isInteger(trade.quantity) && (trade.quantity ?? 0) > 0 &&
    [trade.entryPrice, trade.stopLoss, trade.targetPrice, trade.markPrice].every((price) => typeof price === "number" && Number.isFinite(price) && price > 0) &&
    (trade.stopLoss ?? 0) < (trade.entryPrice ?? 0) &&
    (trade.targetPrice ?? 0) > (trade.entryPrice ?? 0) &&
    (trade.status === "open" || trade.status === "closed") &&
    typeof trade.openedAt === "string" && Number.isFinite(Date.parse(trade.openedAt)) &&
    (trade.status !== "closed" || (typeof trade.closedAt === "string" && Number.isFinite(Date.parse(trade.closedAt)) && typeof trade.exitPrice === "number" && Number.isFinite(trade.exitPrice) && trade.exitPrice > 0));
}

function fromCloudTrade(row: CloudTrade): PaperTrade {
  return {
    id: String(row.id),
    symbol: String(row.symbol),
    exchange: String(row.exchange ?? "NSE"),
    symbolToken: row.symbol_token == null ? undefined : String(row.symbol_token),
    quantity: Number(row.quantity),
    entryPrice: Number(row.entry_price),
    stopLoss: Number(row.stop_loss),
    targetPrice: Number(row.target_price),
    markPrice: Number(row.mark_price),
    status: row.status === "closed" ? "closed" : "open",
    openedAt: String(row.opened_at),
    closedAt: row.closed_at == null ? undefined : String(row.closed_at),
    exitPrice: row.exit_price == null ? undefined : Number(row.exit_price),
    lastQuoteAt: row.last_quote_at == null ? undefined : String(row.last_quote_at),
  };
}

function toCloudTrade(trade: PaperTrade, userId: string) {
  return {
    id: trade.id,
    user_id: userId,
    symbol: trade.symbol,
    exchange: trade.exchange ?? "NSE",
    segment: "equity",
    symbol_token: trade.symbolToken ?? null,
    quantity: trade.quantity,
    entry_price: trade.entryPrice,
    stop_loss: trade.stopLoss,
    target_price: trade.targetPrice,
    mark_price: trade.markPrice,
    status: trade.status,
    opened_at: trade.openedAt,
    closed_at: trade.closedAt ?? null,
    exit_price: trade.exitPrice ?? null,
    last_quote_at: trade.lastQuoteAt ?? null,
    updated_at: new Date().toISOString(),
  };
}

export default function PaperPortfolio() {
  const [capital, setCapital] = useState("100000");
  const [symbol, setSymbol] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [trades, setTrades] = useState<PaperTrade[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudStatus, setCloudStatus] = useState("Connecting to secure cloud storage…");
  const [legacyAvailable, setLegacyAvailable] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notificationStatus, setNotificationStatus] = useState("Browser alerts are optional and currently off.");

  useEffect(() => {
    let active = true;
    async function loadCloudPortfolio() {
      let signedInUserId: string | null = null;
      try {
        const client = getAuthClient();
        const { data: authData, error: authError } = await client.auth.getUser();
        if (authError || !authData.user) throw new Error("Please sign in to load your private paper portfolio.");
        signedInUserId = authData.user.id;
        const scopedKey = userStorageKey(signedInUserId);
        const cachedRaw = window.localStorage.getItem(scopedKey);
        const cached = cachedRaw ? JSON.parse(cachedRaw) as SavedPortfolio : null;
        const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
        const legacy = legacyRaw ? JSON.parse(legacyRaw) as SavedPortfolio : null;
        if (!active) return;
        setUserId(signedInUserId);
        setLegacyAvailable(Boolean(legacy && Array.isArray(legacy.trades) && legacy.trades.some(isValidTrade)));

        const [settingsResult, tradesResult] = await Promise.all([
          client.from("paper_portfolio_settings").select("virtual_capital").eq("user_id", signedInUserId).maybeSingle(),
          client.from("paper_portfolio_trades").select("*").eq("user_id", signedInUserId).order("opened_at", { ascending: false }),
        ]);
        if (settingsResult.error) throw settingsResult.error;
        if (tradesResult.error) throw tradesResult.error;

        const remoteTrades = (tradesResult.data ?? []).map((row) => fromCloudTrade(row as CloudTrade)).filter(isValidTrade);
        const cachedTrades = Array.isArray(cached?.trades) ? cached.trades.filter(isValidTrade) : [];
        const useCache = remoteTrades.length === 0 && cachedTrades.length > 0;
        const nextTrades = useCache ? cachedTrades : remoteTrades;
        const settingsRow = settingsResult.data as unknown as { virtual_capital: number | string } | null;
        const nextCapital = settingsRow
          ? String(settingsRow.virtual_capital)
          : (typeof cached?.capital === "string" ? cached.capital : "100000");
        if (!active) return;
        setTrades(nextTrades);
        setCapital(nextCapital);
        setCloudReady(true);
        setCloudStatus(useCache
          ? "Cloud connected · restoring this account’s local backup to Supabase…"
          : "Cloud connected · portfolio is private to your signed-in account.");
      } catch (reason) {
        if (!active) return;
        if (signedInUserId) {
          try {
            const cachedRaw = window.localStorage.getItem(userStorageKey(signedInUserId));
            const cached = cachedRaw ? JSON.parse(cachedRaw) as SavedPortfolio : null;
            if (cached) {
              setTrades(Array.isArray(cached.trades) ? cached.trades.filter(isValidTrade) : []);
              if (typeof cached.capital === "string") setCapital(cached.capital);
            }
          } catch {
            // Keep the in-memory defaults if the local backup is unreadable.
          }
        }
        setCloudReady(false);
        setCloudStatus("Cloud sync unavailable · changes are kept in this browser until connection is restored.");
        setMessage(reason instanceof Error ? reason.message : "Could not load the cloud portfolio.");
      } finally {
        if (active) setLoaded(true);
      }
    }
    try {
      const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
      const legacy = legacyRaw ? JSON.parse(legacyRaw) as SavedPortfolio : null;
      setLegacyAvailable(Boolean(legacy && Array.isArray(legacy.trades) && legacy.trades.some(isValidTrade)));
    } catch {
      setMessage("Older browser history could not be read. Existing cloud records are unaffected.");
    }
    void loadCloudPortfolio();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!loaded || !userId) return;
    try {
      window.localStorage.setItem(userStorageKey(userId), JSON.stringify({ capital, trades }));
    } catch {
      setCloudStatus("Cloud sync is active, but this browser could not save its local backup.");
    }
  }, [capital, trades, loaded, userId]);

  useEffect(() => {
    if (!loaded || !cloudReady || !userId) return;
    const timer = window.setTimeout(async () => {
      const virtualCapital = Number(capital);
      if (!Number.isFinite(virtualCapital) || virtualCapital <= 0) {
        setCloudStatus("Enter a valid positive virtual capital amount before cloud sync.");
        return;
      }
      setSyncing(true);
      try {
        const client = getAuthClient();
        const { error: settingsError } = await client.from("paper_portfolio_settings").upsert({
          user_id: userId,
          virtual_capital: virtualCapital,
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" });
        if (settingsError) throw settingsError;
        if (trades.length) {
          const { error: tradesError } = await client.from("paper_portfolio_trades").upsert(
            trades.map((trade) => toCloudTrade(trade, userId)),
            { onConflict: "id" },
          );
          if (tradesError) throw tradesError;
        }
        setCloudStatus("All changes saved to your private Supabase portfolio.");
      } catch (reason) {
        setCloudReady(false);
        setCloudStatus("Cloud save failed · local backup retained. Refresh to retry safely.");
        setMessage(reason instanceof Error ? reason.message : "Could not save the cloud portfolio.");
      } finally {
        setSyncing(false);
      }
    }, 650);
    return () => window.clearTimeout(timer);
  }, [capital, trades, loaded, cloudReady, userId]);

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
      available: virtualCapital + realized - invested, unrealized, realized,
      equity: virtualCapital + realized + unrealized, stopAlerts, targetAlerts,
    };
  }, [capital, trades]);

  async function importLegacyHistory() {
    if (!userId || !cloudReady) return;
    setSaving(true);
    setMessage("");
    try {
      const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) throw new Error("No older browser history was found.");
      const legacy = JSON.parse(raw) as SavedPortfolio;
      const oldTrades = Array.isArray(legacy.trades) ? legacy.trades.filter(isValidTrade) : [];
      const imported = oldTrades.map((trade) => ({ ...trade, id: `legacy-${userId}-${trade.id}`.slice(0, 180) }));
      const client = getAuthClient();
      if (typeof legacy.capital === "string" && Number.isFinite(Number(legacy.capital)) && Number(legacy.capital) > 0) {
        const { error } = await client.from("paper_portfolio_settings").upsert({
          user_id: userId, virtual_capital: Number(legacy.capital), updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" });
        if (error) throw error;
      }
      if (imported.length) {
        const { error } = await client.from("paper_portfolio_trades").upsert(imported.map((trade) => toCloudTrade(trade, userId)), { onConflict: "id" });
        if (error) throw error;
      }
      const { data, error: readError } = await client.from("paper_portfolio_trades").select("*").eq("user_id", userId).order("opened_at", { ascending: false });
      if (readError) throw readError;
      setTrades((data ?? []).map((row) => fromCloudTrade(row as CloudTrade)).filter(isValidTrade));
      if (typeof legacy.capital === "string" && Number.isFinite(Number(legacy.capital)) && Number(legacy.capital) > 0) setCapital(legacy.capital);
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      setLegacyAvailable(false);
      setMessage(`Imported ${imported.length} older paper trade(s) into your private cloud portfolio.`);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not import older browser history.");
    } finally {
      setSaving(false);
    }
  }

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
        id: crypto.randomUUID(),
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
      const matchedTrades = openTrades.filter((trade) => quoteMap.has(`${trade.exchange?.toUpperCase()}:${trade.symbolToken}`));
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
        return ltp === undefined ? trade : { ...trade, markPrice: ltp, lastQuoteAt: fetchedAt };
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

  async function clearHistory() {
    if (!userId || !cloudReady || !window.confirm("Delete all cloud and browser paper portfolio trades for this account? This cannot be undone.")) return;
    setSaving(true);
    try {
      const { error } = await getAuthClient().from("paper_portfolio_trades").delete().eq("user_id", userId);
      if (error) throw error;
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      window.localStorage.setItem(userStorageKey(userId), JSON.stringify({ capital, trades: [] }));
      setLegacyAvailable(false);
      setTrades([]);
      setMessage("All paper trades cleared from your cloud portfolio and this browser.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not clear cloud paper history.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="scanner-results" aria-label="Paper portfolio simulator">
      <h2>Paper Portfolio Simulator</h2>
      <p className="notice">Paper trading only. Your virtual capital and trade book sync to your signed-in Supabase account. Angel One is used only for read-only quotes. No real orders are sent.</p>
      <p className="symbol" role="status">{cloudStatus}{syncing ? " · Saving…" : ""}</p>
      {legacyAvailable && cloudReady && <div className="scanner-actions"><span className="symbol">Older paper history was found in this browser. Import it once into this signed-in account.</span><button className="secondary-button" type="button" onClick={importLegacyHistory} disabled={saving}>Import older browser history</button></div>}
      <div className="scanner-filters">
        <label>Virtual starting capital (₹)<input type="number" min="1" step="1000" value={capital} onChange={(event) => setCapital(event.target.value)} disabled={!loaded} /></label>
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
      <button className="primary-button" type="button" onClick={addTrade} disabled={saving || !loaded || !cloudReady}>{saving ? "Saving…" : "Open paper position"}</button>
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
      <div className="scanner-actions"><button className="secondary-button" type="button" onClick={clearHistory} disabled={trades.length === 0 || saving || !cloudReady}>Clear cloud paper history</button></div>
      <p className="symbol">P&amp;L excludes brokerage, taxes, slippage, dividends and corporate actions. Stop/target alerts require manual review; positions do not auto-close. Local browser cache is account-scoped; older unscoped history is imported only after you choose to import it.</p>
    </section>
  );
}