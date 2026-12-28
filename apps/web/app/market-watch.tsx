"use client";

import { useCallback, useEffect, useState } from "react";

type Quote = {
  symbol: string;
  name: string;
  exchange: string;
  price?: number;
  previousClose?: number | null;
  change?: number | null;
  changePercent?: number | null;
  currency?: string;
  timestamp?: number | null;
  status: "ok" | "unavailable";
  error?: string;
};

type MarketResponse = {
  source: string;
  sourceType: string;
  fetchedAt: string;
  freshness: string;
  marketDataDisclaimer: string;
  quotes: Quote[];
  status: "ok" | "partial" | "unavailable";
};

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

const number = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 2,
});

function timeLabel(timestamp?: number | null) {
  if (!timestamp) return "Timestamp unavailable";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(timestamp * 1000));
}

export default function MarketWatch() {
  const [data, setData] = useState<MarketResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/market", { cache: "no-store" });
      if (!response.ok) throw new Error(`Market API failed (${response.status})`);
      const result = (await response.json()) as MarketResponse;
      setData(result);
      if (result.status === "unavailable") {
        setError("Market data source is temporarily unavailable. Try again later.");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load market data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return (
    <section className="market-panel" aria-label="Market watch">
      <div className="market-heading">
        <div>
          <p className="eyebrow">MARKET DATA · READ ONLY</p>
          <h2>Market watch</h2>
          <p className="market-subtitle">NIFTY 50, SENSEX and selected NSE shares</p>
        </div>
        <button className="refresh-btn" onClick={() => void refresh()} disabled={loading}>
          {loading ? "Updating…" : "↻ Refresh"}
        </button>
      </div>

      <div className="feed-note">
        <strong>Unofficial Yahoo Finance feed</strong>
        <span>Prices may be delayed or unavailable. This is for research only, not an exchange-authoritative live feed.</span>
      </div>

      {error && <p className="notice error">{error}</p>}
      <div className="market-table-wrap">
        <table className="market-table">
          <thead>
            <tr><th>Instrument</th><th>Price</th><th>Change</th><th>Change %</th><th>Exchange</th><th>Data time (IST)</th></tr>
          </thead>
          <tbody>
            {(data?.quotes ?? []).map((quote) => (
              <tr key={quote.symbol}>
                <td><strong>{quote.name}</strong><span className="symbol">{quote.symbol}</span></td>
                {quote.status === "ok" ? (
                  <>
                    <td className="price">{inr.format(quote.price ?? 0)}</td>
                    <td className={quote.change !== null && (quote.change ?? 0) >= 0 ? "positive" : "negative"}>
                      {quote.change === null ? "—" : `${(quote.change ?? 0) >= 0 ? "+" : ""}${number.format(quote.change ?? 0)}`}
                    </td>
                    <td className={quote.changePercent !== null && (quote.changePercent ?? 0) >= 0 ? "positive" : "negative"}>
                      {quote.changePercent === null ? "—" : `${(quote.changePercent ?? 0) >= 0 ? "+" : ""}${number.format(quote.changePercent ?? 0)}%`}
                    </td>
                    <td>{quote.exchange}</td>
                    <td className="data-time">{timeLabel(quote.timestamp)}</td>
                  </>
                ) : (
                  <td colSpan={5} className="unavailable">{quote.error || "Quote unavailable"}</td>
                )}
              </tr>
            ))}
            {!data && loading && <tr><td colSpan={6} className="empty-row">Loading market data…</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="market-foot">
        <span>Source: {data?.source ?? "Yahoo Finance"} · auto-refresh every 60 seconds</span>
        <span>Fetched: {data ? timeLabel(Date.parse(data.fetchedAt) / 1000) : "—"}</span>
      </div>
      <p className="market-disclaimer">{data?.marketDataDisclaimer ?? "Indicative research data only. Verify prices independently before decisions."}</p>
    </section>
  );
}
