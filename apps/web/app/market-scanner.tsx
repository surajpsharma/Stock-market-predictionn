"use client";

import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { buildPaperTradePlan, detectIndianSetups, type StrategyCandle, type StrategySetup } from "./strategy-engine";
import RiskBudgetManager from "./risk-budget-manager";

type StrategyRow = { symbol: string; setups: StrategySetup[]; note?: string };

type Instrument = {
  exchange: string; symbol: string; name: string | null; segment: string;
  symbol_token: string; expiry_date: string | null; strike_price: number | null;
  option_type: string | null; lot_size: number;
};
type Quote = { symbolToken: string; tradingSymbol: string; ltp: number; close?: number; exchFeedTime?: string; netChange?: number; percentChange?: number };

let supabase: ReturnType<typeof createClient> | null = null;
function client() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase authentication is not configured.");
  if (!supabase) supabase = createClient(url, key);
  return supabase;
}
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const pct = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

// NSE Capital Market (equity) trading holidays published for 2026 and 2027.
// Keep this calendar segment-specific; derivatives, currency, commodity and BSE
// calendars can differ and must not be inferred from this list.
const NSE_EQUITY_HOLIDAYS: Record<string, string> = {
  "2026-01-15": "Municipal Corporation Election (Maharashtra)",
  "2026-01-26": "Republic Day",
  "2026-03-03": "Holi",
  "2026-03-26": "Shri Ram Navami",
  "2026-03-31": "Shri Mahavir Jayanti",
  "2026-04-03": "Good Friday",
  "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
  "2026-05-01": "Maharashtra Day",
  "2026-05-28": "Bakri Id",
  "2026-06-26": "Muharram",
  "2026-09-14": "Ganesh Chaturthi",
  "2026-10-02": "Mahatma Gandhi Jayanti",
  "2026-10-20": "Dussehra",
  "2026-11-10": "Diwali-Balipratipada",
  "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
  "2026-12-25": "Christmas",
  "2027-01-26": "Republic Day",
  "2027-03-10": "Id-Ul-Fitr (Ramadan Eid)",
  "2027-03-22": "Holi",
  "2027-03-26": "Good Friday",
  "2027-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
  "2027-04-15": "Shri Ram Navami",
  "2027-04-19": "Shri Mahavir Jayanti",
  "2027-05-17": "Bakri Id",
  "2027-06-16": "Muharram",
};

// Muhurat trading dates are not ordinary full-day holidays. Until the exchange
// publishes the special-session timings, do not classify their quotes as fresh.
const NSE_EQUITY_SPECIAL_SESSIONS: Record<string, string> = {
  "2026-11-08": "Diwali Laxmi Pujan (Muhurat Trading)",
  "2027-10-29": "Diwali Laxmi Pujan (Muhurat Trading)",
};

function candleTimer(now: number) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(now));
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  const hour = part("hour"), minute = part("minute"), second = part("second");
  const sessionMinute = hour * 60 + minute;
  const inSession = sessionMinute >= 555 && sessionMinute < 930;
  const remaining = Math.max(0, 300 - ((minute % 5) * 60 + second));
  return { inSession, remaining: `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}` };
}

type Freshness = { label: string; detail: string; tone: "fresh" | "stale" | "closed" | "unknown" };

function parseFeedTime(value?: string): number | null {
  if (!value) return null;
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const months: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  const month = months[match[2]];
  if (month === undefined) return null;
  return Date.UTC(Number(match[3]), month, Number(match[1]), Number(match[4]) - 5, Number(match[5]) - 30, Number(match[6]));
}

function quoteFreshness(value?: string, now = Date.now(), exchange?: string, segment?: string): Freshness {
  const indiaDateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const datePart = (type: string) => indiaDateParts.find((item) => item.type === type)?.value ?? "";
  const indiaDate = datePart("year") + "-" + datePart("month") + "-" + datePart("day");
  // Exchange calendar status must be determined even when Angel One omits feed time.
  if (exchange === "NSE" && segment?.toLowerCase() === "equity" && NSE_EQUITY_SPECIAL_SESSIONS[indiaDate]) {
    return {
      label: "Special session timing unverified",
      detail: NSE_EQUITY_SPECIAL_SESSIONS[indiaDate] + ". Do not treat as a normal session; verify official Muhurat timings.",
      tone: "unknown",
    };
  }
  if (exchange === "NSE" && segment?.toLowerCase() === "equity" && NSE_EQUITY_HOLIDAYS[indiaDate]) {
    return {
      label: "NSE trading holiday",
      detail: NSE_EQUITY_HOLIDAYS[indiaDate] + ". Regular equity session is closed.",
      tone: "closed",
    };
  }
  const timestamp = parseFeedTime(value);
  if (timestamp === null) return { label: "Timestamp unavailable", detail: "Cannot verify quote freshness.", tone: "unknown" };
  const ageMs = now - timestamp;
  if (ageMs < -120_000) return { label: "Timestamp in future", detail: "Check the broker feed clock before using this quote.", tone: "unknown" };
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  const minuteOfDay = Number(part("hour")) * 60 + Number(part("minute"));
  const inSession = ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(part("weekday")) && minuteOfDay >= 555 && minuteOfDay <= 930;
  if (!inSession) return { label: "Outside regular session", detail: "Not a live regular-session intraday quote.", tone: "closed" };
  if (ageMs > 300_000) return { label: "Stale quote", detail: Math.floor(ageMs / 60_000) + " minutes old; do not treat as current.", tone: "stale" };
  return { label: "Recent quote", detail: "Within the 5-minute freshness window; still a REST snapshot.", tone: "fresh" };
}

export default function MarketScanner() {
  const [query, setQuery] = useState("RELIANCE");
  const [exchange, setExchange] = useState("NSE");
  const [segment, setSegment] = useState("equity");
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [strategyRows, setStrategyRows] = useState<StrategyRow[]>([]);
  const [strategyBusy, setStrategyBusy] = useState(false);
  const [strategyError, setStrategyError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  async function search() {
    setBusy(true); setError(""); setInfo(""); setQuotes([]); setSelected([]);
    try {
      const params = new URLSearchParams({ q: query.trim(), exchange, segment, limit: "50" });
      const response = await fetch(`/api/instruments?${params}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Instrument search failed.");
      const rows = (result.instruments ?? []) as Instrument[];
      setInstruments(rows);
      setSelected(rows.slice(0, Math.min(rows.length, 20)).map((row) => row.symbol_token));
      setInfo(rows.length ? `Found ${rows.length} contracts. Select up to 50 and scan quotes.` : "No matching contracts found.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Instrument search failed.");
    } finally { setBusy(false); }
  }

  function toggle(token: string) {
    setSelected((current) => current.includes(token) ? current.filter((value) => value !== token) : current.length < 50 ? [...current, token] : current);
  }

  async function scan() {
    if (!selected.length) { setError("Select at least one instrument first."); return; }
    setBusy(true); setError(""); setInfo(""); setQuotes([]);
    try {
      const { data, error: authError } = await client().auth.getSession();
      const accessToken = data.session?.access_token;
      if (authError || !accessToken) throw new Error("Please sign in again to scan market data.");
      const exchangeTokens: Record<string, string[]> = {};
      for (const item of instruments.filter((row) => selected.includes(row.symbol_token))) {
        exchangeTokens[item.exchange] ??= [];
        exchangeTokens[item.exchange].push(item.symbol_token);
      }
      const response = await fetch("/api/angel-one/market-data", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "quote", mode: "FULL", exchangeTokens }),
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Angel One quote scan failed.");
      const rows = (result.data?.fetched ?? []) as Quote[];
      setQuotes(rows);
      setInfo(`Received ${rows.length} of ${selected.length} selected quote snapshots. This is a snapshot scan, not a continuous stream.`);
      if (rows.length === 0) setError("No quotes returned. Check contract support and broker market-data access.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Market scan failed.");
    } finally { setBusy(false); }
  }

  async function scanStrategies() {
    const candidates = instruments.filter((item) =>
      selected.includes(item.symbol_token) && item.exchange === "NSE" && item.segment.toLowerCase() === "equity"
    ).slice(0, 5);
    if (!candidates.length) {
      setStrategyError("Select at least one NSE equity instrument. Strategy scan is limited to 5 stocks per run.");
      return;
    }
    const now = Date.now();
    const indiaParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
    }).formatToParts(now);
    const part = (type: string) => indiaParts.find((item) => item.type === type)?.value ?? "";
    const indiaDate = part("year") + "-" + part("month") + "-" + part("day");
    const minuteOfDay = Number(part("hour")) * 60 + Number(part("minute"));
    if (!["Mon", "Tue", "Wed", "Thu", "Fri"].includes(part("weekday")) ||
        minuteOfDay < 570 || minuteOfDay > 930 ||
        NSE_EQUITY_HOLIDAYS[indiaDate] || NSE_EQUITY_SPECIAL_SESSIONS[indiaDate]) {
      setStrategyError("Strategy scan is available only during a verified regular NSE equity session (09:30–15:30 IST).");
      return;
    }

    const formatIST = (date: Date) => {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).formatToParts(date);
      const value = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
      return value("year") + "-" + value("month") + "-" + value("day") + " " + value("hour") + ":" + value("minute");
    };

    setStrategyBusy(true);
    setStrategyError("");
    setStrategyRows([]);
    try {
      const { data, error: authError } = await client().auth.getSession();
      const accessToken = data.session?.access_token;
      if (authError || !accessToken) throw new Error("Please sign in again before scanning strategies.");
      const fromDate = formatIST(new Date(now - 7 * 24 * 60 * 60 * 1000));
      const toDate = formatIST(new Date(now));
      const output: StrategyRow[] = [];
      for (const instrument of candidates) {
        const response = await fetch("/api/angel-one/market-data", {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "candles", exchange: instrument.exchange, symbolToken: instrument.symbol_token,
            interval: "FIVE_MINUTE", fromDate, toDate,
          }),
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok) {
          output.push({ symbol: instrument.symbol, setups: [], note: result.error || "Historical candle request failed." });
          continue;
        }
        const candles = (result.candles ?? []) as StrategyCandle[];
        const completed = candles.filter((candle) => {
          const timestamp = Date.parse(candle.timestamp);
          return Number.isFinite(timestamp) && timestamp + 5 * 60 * 1000 <= now;
        });
        const latest = completed[completed.length - 1];
        if (!latest || Date.now() - Date.parse(latest.timestamp) > 10 * 60 * 1000) {
          output.push({ symbol: instrument.symbol, setups: [], note: "Latest completed 5-minute candle is unavailable or stale." });
          continue;
        }
        try {
          output.push({ symbol: instrument.symbol, setups: detectIndianSetups(completed, indiaDate) });
        } catch (reason) {
          output.push({
            symbol: instrument.symbol,
            setups: [],
            note: reason instanceof Error ? reason.message : "Candle validation failed.",
          });
        }
      }
      setStrategyRows(output);
      if (output.every((row) => row.setups.length === 0)) {
        setStrategyError("No eligible setups detected in the selected stocks. This is a valid scan result, not a failed connection.");
      }
    } catch (reason) {
      setStrategyError(reason instanceof Error ? reason.message : "Strategy scan failed.");
    } finally {
      setStrategyBusy(false);
    }
  }

  const instrumentByToken = new Map(instruments.map((item) => [item.symbol_token, item]));
  const changePercent = (quote: Quote): number | null => quote.percentChange ?? (quote.close ? (quote.ltp - quote.close) / quote.close * 100 : null);
  const rows = quotes.map((quote) => ({ quote, instrument: instrumentByToken.get(quote.symbolToken) }))
    .sort((a, b) => (changePercent(b.quote) ?? Number.NEGATIVE_INFINITY) - (changePercent(a.quote) ?? Number.NEGATIVE_INFINITY));
  // Rank movers only when the exchange feed timestamp is recent and the regular session is open.
  // This prevents stale after-hours snapshots from being presented as current market movers.
  const freshRows = rows.filter(({ quote, instrument }) => quoteFreshness(quote.exchFeedTime, clock, instrument?.exchange, instrument?.segment).tone === "fresh");
  const gainers = freshRows.filter(({ quote }) => (changePercent(quote) ?? 0) > 0).slice(0, 5);
  const losers = freshRows.filter(({ quote }) => (changePercent(quote) ?? 0) < 0).slice(-5).reverse();
  const indiaToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(clock);
  const upcomingHolidays = Object.entries(NSE_EQUITY_HOLIDAYS)
    .filter(([date]) => date >= indiaToday)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, 6);
  const upcomingSpecialSessions = Object.entries(NSE_EQUITY_SPECIAL_SESSIONS)
    .filter(([date]) => date >= indiaToday)
    .sort(([a], [b]) => a.localeCompare(b));

  return (
    <section className="module scanner-panel" aria-label="Market scanner">
      <div className="module-head"><span className="number">SCANNER · READ ONLY</span><span className="status">Paper research</span></div>
      <h2>Market scanner</h2>
      <p>Search Angel One contracts and scan up to 50 selected instruments using read-only quote snapshots. Detected setups include educational paper plans only; no live orders are supported.</p>
      <section className="scanner-results" aria-label="NSE equity holiday calendar">
        <h3>NSE Equity Holiday Calendar · 2026–27</h3>
        <p className="notice">Exchange-published full-day NSE equity holidays. This calendar is visible even before you run a quote scan.</p>
        {upcomingHolidays.length ? (
          <div className="market-table-wrap"><table className="market-table">
            <thead><tr><th>Date</th><th>Holiday</th><th>Status</th></tr></thead>
            <tbody>{upcomingHolidays.map(([date, name]) => <tr key={date}><td className="data-time">{date}</td><td>{name}</td><td><span className="scanner-freshness closed">Market closed</span></td></tr>)}</tbody>
          </table></div>
        ) : <p className="notice">No remaining published full-day NSE equity holidays in the loaded 2026–27 calendar.</p>}
        {upcomingSpecialSessions.length > 0 && (
          <div className="notice"><strong>Special sessions:</strong> {upcomingSpecialSessions.map(([date, name]) => date + " · " + name + " (timings not verified)").join("; ")}.</div>
        )}
        <p className="symbol">Scope: NSE equity only. BSE, F&O, currency, commodity and unscheduled exchange closures are not included.</p>
      </section>
      <div className="scanner-filters">
        <label>Symbol or name<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. RELIANCE" maxLength={40} /></label>
        <label>Exchange<select value={exchange} onChange={(event) => setExchange(event.target.value)}><option>NSE</option><option>BSE</option><option>NFO</option><option>BFO</option><option>MCX</option><option>CDS</option><option>NCX</option></select></label>
        <label>Segment<select value={segment} onChange={(event) => setSegment(event.target.value)}><option value="equity">Equity</option><option value="futures">Futures</option><option value="options">Options</option><option value="currency">Currency</option><option value="commodity">Commodity</option><option value="other">Other</option></select></label>
        <button className="submit-btn" type="button" onClick={search} disabled={busy || query.trim().length < 2}>{busy ? "Working…" : "Search contracts"}</button>
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {info && <p className="notice" role="status">{info}</p>}
      {instruments.length > 0 && (
        <>
          <div className="scanner-selection"><span>{selected.length} selected · maximum 50</span><button type="button" className="refresh-btn" onClick={() => setSelected(instruments.slice(0, 50).map((item) => item.symbol_token))}>Select first 50</button><button type="button" className="refresh-btn" onClick={() => setSelected([])}>Clear</button><button type="button" className="submit-btn" onClick={scan} disabled={busy || selected.length === 0}>{busy ? "Scanning…" : "Scan selected"}</button><button type="button" className="submit-btn" onClick={scanStrategies} disabled={busy || strategyBusy || selected.length === 0}>{strategyBusy ? "Analysing candles…" : "Scan strategies · max 5"}</button></div>
          <div className="market-table-wrap"><table className="market-table scanner-table"><thead><tr><th>Select</th><th>Contract</th><th>Exchange</th><th>Segment</th><th>Expiry</th><th>Strike</th><th>Lot</th><th>Token</th></tr></thead><tbody>
            {instruments.map((item) => <tr key={item.symbol_token}><td><input aria-label={`Select ${item.symbol}`} type="checkbox" checked={selected.includes(item.symbol_token)} onChange={() => toggle(item.symbol_token)} /></td><td><strong>{item.symbol}</strong><span className="symbol">{item.name}</span></td><td>{item.exchange}</td><td>{item.segment}</td><td>{item.expiry_date ?? "—"}</td><td>{item.strike_price ?? "—"} {item.option_type ?? ""}</td><td>{item.lot_size}</td><td>{item.symbol_token}</td></tr>)}
          </tbody></table></div>
        </>
      )}
      {quotes.length > 0 && (
        <div className="scanner-results"><h3>Quote scan results · highest change first</h3>
          <p className="notice">Freshness uses the exchange feed timestamp and India session hours (09:15–15:30, Monday–Friday). Published 2026–27 NSE equity holidays are checked; BSE, derivatives, currency, commodity calendars and special-session timings are not verified.</p>
          <div className="market-table-wrap"><table className="market-table"><thead><tr><th>Instrument</th><th>LTP</th><th>Change</th><th>Change %</th><th>Feed timestamp</th><th>Freshness</th></tr></thead><tbody>
          {rows.map(({ quote, instrument }) => { const change = quote.netChange ?? (quote.close !== undefined ? quote.ltp - quote.close : null); const changePercent = quote.percentChange ?? (quote.close ? (quote.ltp - quote.close) / quote.close * 100 : null); const freshness = quoteFreshness(quote.exchFeedTime, clock, instrument?.exchange, instrument?.segment); return <tr key={quote.symbolToken}><td><strong>{instrument?.symbol ?? quote.tradingSymbol}</strong><span className="symbol">{instrument?.exchange ?? ""} · {instrument?.segment ?? ""}</span></td><td className="price">{money.format(quote.ltp)}</td><td className={change !== null && change >= 0 ? "positive" : "negative"}>{change === null ? "—" : (change >= 0 ? "+" : "") + pct.format(change)}</td><td className={changePercent !== null && changePercent >= 0 ? "positive" : "negative"}>{changePercent === null ? "—" : (changePercent >= 0 ? "+" : "") + pct.format(changePercent) + "%"}</td><td className="data-time">{quote.exchFeedTime ?? "Unavailable"}</td><td><span className={"scanner-freshness " + freshness.tone}>{freshness.label}</span><span className="symbol">{freshness.detail}</span></td></tr>; })}
        </tbody></table></div></div>
      )}
      {strategyError && <p className="notice" role="status">{strategyError}</p>}
      {strategyRows.length > 0 && (
        <section className="scanner-results" aria-label="Candle strategy scan">
          <h3>Strategy scan · NSE equities · 5-minute candles</h3>
          <div className="scanner-mover">
            <span>5-minute candle close timer · IST</span>
            <strong>{candleTimer(clock).inSession ? candleTimer(clock).remaining : "SESSION CLOSED"}</strong>
            <small>{candleTimer(clock).inSession ? "Wait for the candle to close; the scanner uses completed candles only." : "Countdown is inactive outside the regular NSE equity session."}</small>
          </div>
          <p className="notice">Signals are deterministic pattern detections from completed Angel One candles, not recommendations. Historical setups are not displayed as current signals. The timer follows device time converted to IST; it does not confirm exchange feed freshness.</p>
          <div className="market-table-wrap"><table className="market-table">
            <thead><tr><th>Stock</th><th>Detected setup</th><th>Status</th><th>Entry reference</th><th>Stop-loss</th><th>2R target</th><th>Risk/reward</th><th>Observed at</th><th>Plan note</th></tr></thead>
            <tbody>{strategyRows.flatMap((row) => row.setups.length
              ? row.setups.map((setup) => {
                const plan = buildPaperTradePlan(setup);
                return <tr key={row.symbol + setup.strategy}>
                  <td><strong>{row.symbol}</strong></td><td>{setup.strategy.replaceAll("_", " ")}</td>
                  <td><span className={"scanner-freshness " + (setup.status === "confirmed" ? "fresh" : "unknown")}>{setup.status}</span></td>
                  <td className="price">{money.format(plan.entryPrice)}</td><td className="price">{money.format(plan.stopLoss)}</td>
                  <td className="price">{plan.status === "valid" ? money.format(plan.targetPrice) : "—"}</td>
                  <td>{plan.status === "valid" ? "1:" + pct.format(plan.riskReward) : "Invalid"}</td>
                  <td className="data-time">{setup.observedAt}</td><td>{plan.reason}</td>
                </tr>;
              })
              : [<tr key={row.symbol + "-none"}><td><strong>{row.symbol}</strong></td><td colSpan={8}>{row.note ?? "No supported setup detected on the latest completed candle."}</td></tr>]
            )}</tbody>
          </table></div>
        </section>
      )}
      {strategyRows.length > 0 && <RiskBudgetManager rows={strategyRows} />}
      {quotes.length > 0 && (
        <div className="scanner-movers-grid">
          <section className="scanner-results" aria-label="Top gainers">
            <h3>Top 5 Gainers · selected instruments</h3>
            {gainers.length ? <div className="market-table-wrap"><table className="market-table"><thead><tr><th>Instrument</th><th>LTP</th><th>Change %</th></tr></thead><tbody>
              {gainers.map(({ quote, instrument }) => <tr key={quote.symbolToken}><td><strong>{instrument?.symbol ?? quote.tradingSymbol}</strong><span className="symbol">{instrument?.exchange ?? ""}</span></td><td className="price">{money.format(quote.ltp)}</td><td className="positive">+{pct.format(changePercent(quote) ?? 0)}%</td></tr>)}
            </tbody></table></div> : <p className="notice">No fresh positive movers in this scan.</p>}
          </section>
          <section className="scanner-results" aria-label="Top losers">
            <h3>Top 5 Losers · selected instruments</h3>
            {losers.length ? <div className="market-table-wrap"><table className="market-table"><thead><tr><th>Instrument</th><th>LTP</th><th>Change %</th></tr></thead><tbody>
              {losers.map(({ quote, instrument }) => <tr key={quote.symbolToken}><td><strong>{instrument?.symbol ?? quote.tradingSymbol}</strong><span className="symbol">{instrument?.exchange ?? ""}</span></td><td className="price">{money.format(quote.ltp)}</td><td className="negative">{pct.format(changePercent(quote) ?? 0)}%</td></tr>)}
            </tbody></table></div> : <p className="notice">No fresh negative movers in this scan.</p>}
          </section>
        </div>
      )}
      <p className="market-disclaimer">Data source: authenticated Angel One SmartAPI. Freshness labels are estimates, not exchange status guarantees. Quote snapshots are REST responses, not continuous streaming. Contract support depends on Angel One API access. Research only; no order placement.</p>
    </section>
  );
}
