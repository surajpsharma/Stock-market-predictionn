"use client";

import { FormEvent, useState } from "react";

type Instrument = {
  exchange: string;
  symbol: string;
  name: string | null;
  segment: string;
  instrument_type: string | null;
  expiry_date: string | null;
  strike_price: number | string | null;
  option_type: string | null;
  lot_size: number | string | null;
  symbol_token: string | null;
  tick_size: number | string | null;
};

type SearchResponse = {
  status: "ok" | "error";
  instruments?: Instrument[];
  expiries?: string[];
  count?: number;
  error?: string;
};

const exchanges = ["", "NSE", "NFO", "BSE", "BFO", "MCX", "CDS", "NCX"];
const segments = [
  { value: "", label: "All segments" },
  { value: "equity", label: "Equity" },
  { value: "futures", label: "Futures" },
  { value: "options", label: "Options" },
  { value: "currency", label: "Currency" },
  { value: "commodity", label: "Commodity" },
  { value: "other", label: "Other" },
];

function displayDate(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${value}T00:00:00+05:30`));
}

function displayNumber(value: number | string | null) {
  if (value === null || value === "") return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number(value));
}

export default function InstrumentExplorer() {
  const [query, setQuery] = useState("");
  const [exchange, setExchange] = useState("NSE");
  const [segment, setSegment] = useState("");
  const [optionType, setOptionType] = useState("");
  const [expiry, setExpiry] = useState("");
  const [expiries, setExpiries] = useState<string[]>([]);
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanQuery = query.trim();
    if (cleanQuery.length < 2) {
      setError("Enter at least 2 characters, for example RELIANCE or NIFTY.");
      return;
    }

    setLoading(true);
    setError("");
    setSearched(true);
    const params = new URLSearchParams({ q: cleanQuery, limit: "50" });
    if (exchange) params.set("exchange", exchange);
    if (segment) params.set("segment", segment);
    if (optionType && segment === "options") params.set("optionType", optionType);
    if (expiry && segment === "options") params.set("expiry", expiry);

    try {
      const [resultResponse, expiryResponse] = await Promise.all([
        fetch(`/api/instruments?${params.toString()}`, { cache: "no-store" }),
        segment === "options"
          ? fetch(`/api/instruments?${new URLSearchParams({ q: cleanQuery, exchange, segment, mode: "expiries" }).toString()}`, { cache: "no-store" })
          : Promise.resolve(null),
      ]);
      const result = (await resultResponse.json()) as SearchResponse;
      if (!resultResponse.ok || result.status !== "ok") throw new Error(result.error || "Instrument search failed.");
      setInstruments(result.instruments ?? []);

      if (expiryResponse) {
        const expiryResult = (await expiryResponse.json()) as SearchResponse;
        if (expiryResponse.ok && expiryResult.status === "ok") {
          const available = expiryResult.expiries ?? [];
          setExpiries(available);
          if (expiry && !available.includes(expiry)) setExpiry("");
        } else {
          setExpiries([]);
        }
      } else {
        setExpiries([]);
        setExpiry("");
        setOptionType("");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not search the instrument catalogue.");
      setInstruments([]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="instrument-panel" aria-label="Instrument search">
      <div className="instrument-heading">
        <div>
          <p className="eyebrow">ANGEL ONE CONTRACT MASTER · READ ONLY</p>
          <h2>Instrument explorer</h2>
          <p className="market-subtitle">Search equities, futures, options and supported exchange contracts.</p>
        </div>
        <span className="instrument-count">145K+ catalogued</span>
      </div>

      <form className="instrument-filters" onSubmit={search}>
        <label className="instrument-query">
          Search symbol or name
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try RELIANCE, TCS or NIFTY" minLength={2} maxLength={40} />
        </label>
        <label>
          Exchange
          <select value={exchange} onChange={(event) => { setExchange(event.target.value); setExpiry(""); }}>
            {exchanges.map((value) => <option key={value || "all"} value={value}>{value || "All exchanges"}</option>)}
          </select>
        </label>
        <label>
          Segment
          <select value={segment} onChange={(event) => { setSegment(event.target.value); setExpiry(""); setOptionType(""); }}>
            {segments.map((item) => <option key={item.value || "all"} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        {segment === "options" && (
          <>
            <label>
              Option side
              <select value={optionType} onChange={(event) => setOptionType(event.target.value)}>
                <option value="">CE + PE</option>
                <option value="CE">CE only</option>
                <option value="PE">PE only</option>
              </select>
            </label>
            <label>
              Expiry
              <select value={expiry} onChange={(event) => setExpiry(event.target.value)}>
                <option value="">All upcoming expiries</option>
                {expiries.map((value) => <option key={value} value={value}>{displayDate(value)}</option>)}
              </select>
            </label>
          </>
        )}
        <button className="instrument-search-btn" type="submit" disabled={loading || query.trim().length < 2}>{loading ? "Searching…" : "Search instruments"}</button>
      </form>

      {error && <p className="notice error" role="alert">{error}</p>}
      {searched && !loading && !error && <p className="instrument-result-note">Showing {instruments.length} result{instruments.length === 1 ? "" : "s"} · maximum 50 per search.</p>}
      <div className="market-table-wrap">
        <table className="market-table instrument-table">
          <thead>
            <tr><th>Trading symbol</th><th>Exchange</th><th>Segment</th><th>Expiry</th><th>Strike</th><th>Type</th><th>Lot size</th><th>Token</th></tr>
          </thead>
          <tbody>
            {instruments.map((item) => (
              <tr key={`${item.exchange}-${item.symbol_token ?? item.symbol}`}>
                <td><strong>{item.name || item.symbol}</strong><span className="symbol">{item.symbol}</span></td>
                <td>{item.exchange}</td>
                <td>{item.segment}</td>
                <td>{displayDate(item.expiry_date)}</td>
                <td>{displayNumber(item.strike_price)}</td>
                <td>{item.option_type || item.instrument_type || "—"}</td>
                <td>{displayNumber(item.lot_size)}</td>
                <td className="data-time">{item.symbol_token || "—"}</td>
              </tr>
            ))}
            {!instruments.length && <tr><td colSpan={8} className="empty-row">{loading ? "Searching the instrument master…" : searched && !error ? "No matching instruments. Try another symbol or exchange." : "Search by a symbol or company/index name to begin."}</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="market-disclaimer">This is Angel One instrument reference data (symbols, tokens, expiry and lot sizes), not live prices or a live order connection. Verify contract details with your broker before use.</p>
    </section>
  );
}
