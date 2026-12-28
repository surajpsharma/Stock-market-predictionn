"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";

type Instrument = {
  symbol: string;
  name: string | null;
  exchange: string;
  segment: string;
  symbol_token: string;
};

type Quote = {
  symbol: string;
  name: string;
  exchange: string;
  price?: number;
  previousClose?: number | null;
  change?: number | null;
  changePercent?: number | null;
  timestamp?: string | null;
  status: "ok" | "unavailable";
  error?: string;
};

type MarketResponse = {
  source: string;
  fetchedAt: string;
  freshness: string;
  marketDataDisclaimer: string;
  quotes: Quote[];
  status: "ok" | "partial" | "unavailable";
};

type AngelQuote = {
  exchange: string;
  tradingSymbol: string;
  symbolToken: string;
  ltp: number;
  close?: number;
  exchFeedTime?: string;
};

const WATCHLIST = [
  { symbol: "99926000", name: "NIFTY 50", exchange: "NSE", query: "NIFTY 50", index: true },
  { name: "SENSEX", exchange: "BSE", query: "SENSEX", index: true },
  { name: "RELIANCE", exchange: "NSE", query: "RELIANCE", index: false },
  { name: "TCS", exchange: "NSE", query: "TCS", index: false },
  { name: "HDFC BANK", exchange: "NSE", query: "HDFCBANK", index: false },
  { name: "INFOSYS", exchange: "NSE", query: "INFY", index: false },
  { name: "ICICI BANK", exchange: "NSE", query: "ICICIBANK", index: false },
  { name: "STATE BANK", exchange: "NSE", query: "SBIN", index: false },
] as const;

let supabase: ReturnType<typeof createClient> | null = null;
function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase authentication is not configured.");
  if (!supabase) supabase = createClient(url, key);
  return supabase;
}

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

function timeLabel(value?: string | null) {
  if (!value) return "Timestamp unavailable";
  return value;
}

async function findInstrument(item: (typeof WATCHLIST)[number]): Promise<Instrument | null> {
  if ("symbol" in item && item.symbol === "99926000") {
    return {
      symbol: "Nifty 50", name: "NIFTY 50", exchange: "NSE",
      segment: "equity", symbol_token: "99926000",
    };
  }
  const params = new URLSearchParams({
    q: item.query,
    exchange: item.exchange,
    limit: "50",
  });
  const response = await fetch(`/api/instruments?${params.toString()}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Instrument lookup failed for ${item.name}.`);
  const payload = await response.json() as { instruments?: Instrument[] };
  const rows = payload.instruments ?? [];
  const query = item.query.toUpperCase();
  return rows.find((row) => {
    const symbol = row.symbol.toUpperCase();
    const name = (row.name ?? "").toUpperCase();
    if (item.index) return symbol === query || name === query || name.includes(query);
    return symbol === `${query}-EQ` || symbol === query;
  }) ?? null;
}

export default function MarketWatch() {
  const [data, setData] = useState<MarketResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data: sessionData, error: sessionError } = await getSupabase().auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (sessionError || !accessToken) throw new Error("Please sign in again to load your market watch.");
      const lookups = await Promise.all(WATCHLIST.map(async (item) => {
        try {
          const instrument = await findInstrument(item);
          return { item, instrument, error: instrument ? undefined : "Instrument not found in the latest Angel One master." };
        } catch (reason) {
          return { item, instrument: null, error: reason instanceof Error ? reason.message : "Instrument lookup failed." };
        }
      }));

      const exchangeTokens: Record<string, string[]> = {};
      for (const result of lookups) {
        if (!result.instrument) continue;
        const exchange = result.instrument.exchange;
        exchangeTokens[exchange] ??= [];
        exchangeTokens[exchange].push(result.instrument.symbol_token);
      }
      const tokens = Object.values(exchangeTokens).flat();
      if (tokens.length === 0) throw new Error("No watchlist instruments were found in the Angel One instrument master.");

      const response = await fetch("/api/angel-one/market-data", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "quote", mode: "FULL", exchangeTokens }),
        cache: "no-store",
      });
      const payload = await response.json() as {
        error?: string;
        source?: string;
        fetchedAt?: string;
        data?: { fetched?: AngelQuote[] };
      };
      if (!response.ok) throw new Error(payload.error || `Angel One quote request failed (${response.status}).`);

      const fetched = payload.data?.fetched ?? [];
      const byToken = new Map(fetched.map((quote) => [quote.symbolToken, quote]));
      const quotes: Quote[] = lookups.map(({ item, instrument, error: lookupError }) => {
        if (!instrument) {
          return {
            symbol: item.query, name: item.name, exchange: item.exchange,
            status: "unavailable", error: lookupError || "Instrument unavailable.",
          };
        }
        const quote = byToken.get(instrument.symbol_token);
        if (!quote || !Number.isFinite(quote.ltp)) {
          return {
            symbol: instrument.symbol, name: item.name, exchange: item.exchange,
            status: "unavailable", error: "Angel One did not return this instrument.",
          };
        }
        const previousClose = typeof quote.close === "number" ? quote.close : null;
        const change = previousClose !== null ? quote.ltp - previousClose : null;
        const changePercent = previousClose ? (change! / previousClose) * 100 : null;
        return {
          symbol: instrument.symbol, name: item.name, exchange: instrument.exchange,
          price: quote.ltp, previousClose, change, changePercent,
          timestamp: quote.exchFeedTime ?? payload.fetchedAt ?? null,
          status: "ok",
        };
      });
      const okCount = quotes.filter((quote) => quote.status === "ok").length;
      setData({
        source: payload.source ?? "Angel One SmartAPI",
        fetchedAt: payload.fetchedAt ?? new Date().toISOString(),
        freshness: "Broker quote snapshot; exchange feed timestamp shown where supplied.",
        marketDataDisclaimer: "Read-only Angel One broker data for research and paper trading. Quote snapshots are not continuous streaming prices; verify data freshness before any decision.",
        quotes,
        status: okCount === 0 ? "unavailable" : okCount === quotes.length ? "ok" : "partial",
      });
      if (okCount === 0) setError("Angel One returned no usable watchlist quotes. Check broker connection and instrument tokens.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load Angel One market data.");
      setData(null);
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
          <p className="eyebrow">MARKET DATA · ANGEL ONE · READ ONLY</p>
          <h2>Market watch</h2>
          <p className="market-subtitle">NIFTY 50, SENSEX and selected NSE shares</p>
        </div>
        <button className="refresh-btn" onClick={() => void refresh()} disabled={loading}>
          {loading ? "Updating…" : "↻ Refresh"}
        </button>
      </div>

      <div className="feed-note">
        <strong>Angel One SmartAPI quote snapshot</strong>
        <span>Data is fetched from your authenticated, read-only broker session. Automatic refresh runs every 60 seconds; this is not continuous WebSocket streaming.</span>
      </div>

      {error && <p className="notice error">{error}</p>}
      <div className="market-table-wrap">
        <table className="market-table">
          <thead>
            <tr><th>Instrument</th><th>Price</th><th>Change</th><th>Change %</th><th>Exchange</th><th>Data time (IST)</th></tr>
          </thead>
          <tbody>
            {(data?.quotes ?? []).map((quote) => (
              <tr key={quote.exchange + quote.symbol}>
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
            {!data && loading && <tr><td colSpan={6} className="empty-row">Loading Angel One market data…</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="market-foot">
        <span>Source: {data?.source ?? "Angel One SmartAPI"} · auto-refresh every 60 seconds</span>
        <span>Fetched: {data ? timeLabel(new Date(data.fetchedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })) : "—"}</span>
      </div>
      <p className="market-disclaimer">{data?.marketDataDisclaimer ?? "Read-only broker data for research and paper trading."}</p>
    </section>
  );
}
