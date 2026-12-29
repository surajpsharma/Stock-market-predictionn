"use client";

import { useState } from "react";
import { createClient } from "@supabase/supabase-js";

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

export default function MarketScanner() {
  const [query, setQuery] = useState("RELIANCE");
  const [exchange, setExchange] = useState("NSE");
  const [segment, setSegment] = useState("equity");
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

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

  const instrumentByToken = new Map(instruments.map((item) => [item.symbol_token, item]));
  const rows = quotes.map((quote) => ({ quote, instrument: instrumentByToken.get(quote.symbolToken) }))
    .sort((a, b) => (b.quote.percentChange ?? ((b.quote.ltp - (b.quote.close ?? b.quote.ltp)) / (b.quote.close || 1) * 100)) - (a.quote.percentChange ?? ((a.quote.ltp - (a.quote.close ?? a.quote.ltp)) / (a.quote.close || 1) * 100)));

  return (
    <section className="module scanner-panel" aria-label="Market scanner">
      <div className="module-head"><span className="number">SCANNER · READ ONLY</span><span className="status">Paper research</span></div>
      <h2>Market scanner</h2>
      <p>Search Angel One contracts and scan up to 50 selected instruments using read-only quote snapshots. This scanner does not create buy or sell signals.</p>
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
          <div className="scanner-selection"><span>{selected.length} selected · maximum 50</span><button type="button" className="refresh-btn" onClick={() => setSelected(instruments.slice(0, 50).map((item) => item.symbol_token))}>Select first 50</button><button type="button" className="refresh-btn" onClick={() => setSelected([])}>Clear</button><button type="button" className="submit-btn" onClick={scan} disabled={busy || selected.length === 0}>{busy ? "Scanning…" : "Scan selected"}</button></div>
          <div className="market-table-wrap"><table className="market-table scanner-table"><thead><tr><th>Select</th><th>Contract</th><th>Exchange</th><th>Segment</th><th>Expiry</th><th>Strike</th><th>Lot</th><th>Token</th></tr></thead><tbody>
            {instruments.map((item) => <tr key={item.symbol_token}><td><input aria-label={`Select ${item.symbol}`} type="checkbox" checked={selected.includes(item.symbol_token)} onChange={() => toggle(item.symbol_token)} /></td><td><strong>{item.symbol}</strong><span className="symbol">{item.name}</span></td><td>{item.exchange}</td><td>{item.segment}</td><td>{item.expiry_date ?? "—"}</td><td>{item.strike_price ?? "—"} {item.option_type ?? ""}</td><td>{item.lot_size}</td><td>{item.symbol_token}</td></tr>)}
          </tbody></table></div>
        </>
      )}
      {quotes.length > 0 && (
        <div className="scanner-results"><h3>Quote scan results · highest change first</h3><div className="market-table-wrap"><table className="market-table"><thead><tr><th>Instrument</th><th>LTP</th><th>Change</th><th>Change %</th><th>Feed timestamp</th></tr></thead><tbody>
          {rows.map(({ quote, instrument }) => { const change = quote.netChange ?? (quote.close !== undefined ? quote.ltp - quote.close : null); const changePercent = quote.percentChange ?? (quote.close ? (quote.ltp - quote.close) / quote.close * 100 : null); return <tr key={quote.symbolToken}><td><strong>{instrument?.symbol ?? quote.tradingSymbol}</strong><span className="symbol">{instrument?.exchange ?? ""} · {instrument?.segment ?? ""}</span></td><td className="price">{money.format(quote.ltp)}</td><td className={change !== null && change >= 0 ? "positive" : "negative"}>{change === null ? "—" : `${change >= 0 ? "+" : ""}${pct.format(change)}`}</td><td className={changePercent !== null && changePercent >= 0 ? "positive" : "negative"}>{changePercent === null ? "—" : `${changePercent >= 0 ? "+" : ""}${pct.format(changePercent)}%`}</td><td className="data-time">{quote.exchFeedTime ?? "Unavailable"}</td></tr>; })}
        </tbody></table></div></div>
      )}
      <p className="market-disclaimer">Data source: authenticated Angel One SmartAPI. Quote snapshots can be delayed or stale, especially outside market hours. Contract support depends on Angel One API access. Research only; no order placement.</p>
    </section>
  );
}
