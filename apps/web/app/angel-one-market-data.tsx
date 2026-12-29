"use client";

import { useMemo, useState } from "react";
import { createClient } from "@supabase/supabase-js";

type Candle = { timestamp: string; open: number; high: number; low: number; close: number; volume: number };
type Interval = { label: string; api: string; days: number };
const intervals: Interval[] = [
  { label: "1m", api: "ONE_MINUTE", days: 3 },
  { label: "3m", api: "THREE_MINUTE", days: 5 },
  { label: "5m", api: "FIVE_MINUTE", days: 5 },
  { label: "10m", api: "TEN_MINUTE", days: 20 },
  { label: "15m", api: "FIFTEEN_MINUTE", days: 30 },
  { label: "30m", api: "THIRTY_MINUTE", days: 30 },
  { label: "1H", api: "ONE_HOUR", days: 90 },
  { label: "1D", api: "ONE_DAY", days: 365 },
];
let supabase: ReturnType<typeof createClient> | null = null;
function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase authentication is not configured.");
  if (!supabase) supabase = createClient(url, key);
  return supabase;
}
function istDate(daysAgo: number) {
  const date = new Date(Date.now() - daysAgo * 86400000);
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
}
function price(value: number) {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
}
function timestamp(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(parsed);
}

export default function AngelOneMarketData({ onReconnect }: { onReconnect: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [interval, setInterval] = useState(intervals[2]);
  const [fetchedAt, setFetchedAt] = useState("");
  const [quote, setQuote] = useState<unknown>(null);

  async function loadCandles(selected = interval) {
    setBusy(true);
    setMessage("");
    setCandles([]);
    try {
      const { data, error } = await getSupabase().auth.getSession();
      if (error || !data.session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch("/api/angel-one/market-data", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "candles", exchange: "NSE", symbolToken: "99926000",
          interval: selected.api, fromDate: istDate(selected.days), toDate: istDate(0),
        }),
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || `Historical data request failed (${response.status}).`);
      const valid = Array.isArray(payload.candles) ? payload.candles.filter((item: Candle) =>
        item && Number.isFinite(Date.parse(item.timestamp)) &&
        [item.open, item.high, item.low, item.close, item.volume].every(Number.isFinite)
      ) : [];
      setCandles(valid);
      setFetchedAt(payload.fetchedAt || new Date().toISOString());
      setMessage(valid.length ? `${valid.length} historical candles loaded from Angel One.` : "Angel One returned no candles for this period. Try another interval or check the market-data connection.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not fetch historical candles.");
    } finally {
      setBusy(false);
    }
  }

  async function loadQuote() {
    try {
      const { data, error } = await getSupabase().auth.getSession();
      if (error || !data.session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch("/api/angel-one/market-data", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "quote", mode: "FULL", exchangeTokens: { NSE: ["99926000"] } }),
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Quote request failed.");
      setQuote(payload.data);
      setMessage("Latest available Angel One quote snapshot received.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not fetch quote.");
    }
  }

  const latest = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  const change = latest && previous ? latest.close - previous.close : 0;
  const changePct = previous && previous.close ? (change / previous.close) * 100 : 0;
  const chart = useMemo(() => {
    if (!candles.length) return null;
    const width = 920, height = 390, left = 12, right = 76, top = 18, priceBottom = 284, volumeTop = 310, bottom = 360;
    const highs = candles.map((c) => c.high), lows = candles.map((c) => c.low);
    const min = Math.min(...lows), max = Math.max(...highs);
    const pad = (max - min || max * 0.01 || 1) * 0.08;
    const floor = min - pad, ceiling = max + pad;
    const xStep = (width - left - right) / candles.length;
    const bodyWidth = Math.max(2, Math.min(12, xStep * 0.62));
    const y = (value: number) => priceBottom - ((value - floor) / (ceiling - floor)) * (priceBottom - top);
    const maxVolume = Math.max(1, ...candles.map((c) => c.volume));
    const points = candles.map((c, i) => {
      const x = left + xStep * (i + 0.5);
      const rising = c.close >= c.open;
      const bodyTop = y(Math.max(c.open, c.close));
      const bodyBottom = y(Math.min(c.open, c.close));
      return { x, rising, wickY: y(c.high), wickBottom: y(c.low), bodyY: bodyTop, bodyHeight: Math.max(1, bodyBottom - bodyTop), volumeY: bottom - (c.volume / maxVolume) * (bottom - volumeTop), volumeHeight: Math.max(1, (c.volume / maxVolume) * (bottom - volumeTop)) };
    });
    const ticks = Array.from({ length: 5 }, (_, i) => floor + ((ceiling - floor) * i) / 4);
    return { width, height, left, right, top, priceBottom, volumeTop, bottom, points, ticks, y, floor, ceiling, bodyWidth, xStep };
  }, [candles]);

  return (
    <section className="module angel-data-panel" aria-label="Angel One historical price chart">
      <div className="module-head"><span className="number">ANGEL ONE · HISTORICAL DATA</span><span className="status">READ ONLY</span></div>
      <div className="chart-title-row">
        <div><h2>NIFTY 50</h2><p>NSE index · Token 99926000 · Historical candles</p></div>
        {latest && <div className="chart-price"><strong>₹{price(latest.close)}</strong><span className={change >= 0 ? "positive" : "negative"}>{change >= 0 ? "+" : ""}{price(change)} ({changePct.toFixed(2)}%)</span></div>}
      </div>
      <div className="chart-toolbar">
        <div className="chart-intervals" aria-label="Chart timeframe">
          {intervals.map((item) => <button key={item.api} type="button" className={interval.api === item.api ? "interval-btn active" : "interval-btn"} onClick={() => setInterval(item)} disabled={busy}>{item.label}</button>)}
        </div>
        <button className="submit-btn chart-load-btn" type="button" onClick={() => void loadCandles()} disabled={busy}>{busy ? "Loading…" : "Load chart"}</button>
      </div>
      <div className="chart-legend"><span><i className="legend-up" /> Bullish</span><span><i className="legend-down" /> Bearish</span><span>▥ Volume</span><span className="chart-source">Source: Angel One SmartAPI</span></div>
      <div className="price-chart">
        {chart ? (
          <svg viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label={`NIFTY 50 ${interval.label} candlestick chart with volume`}>
            {chart.ticks.map((tick) => <g key={tick}><line x1={chart.left} x2={chart.width - chart.right + 4} y1={chart.y(tick)} y2={chart.y(tick)} className="chart-gridline" /><text x={chart.width - chart.right + 10} y={chart.y(tick) + 4} className="chart-axis-label">{price(tick)}</text></g>)}
            <line x1={chart.left} x2={chart.width - chart.right + 4} y1={chart.volumeTop - 10} y2={chart.volumeTop - 10} className="chart-gridline" />
            {chart.points.map((point, index) => <g key={candles[index].timestamp}>
              <line x1={point.x} x2={point.x} y1={point.wickY} y2={point.wickBottom} className={point.rising ? "candle-wick-up" : "candle-wick-down"} />
              <rect x={point.x - chart.bodyWidth / 2} y={point.bodyY} width={chart.bodyWidth} height={point.bodyHeight} rx="1" className={point.rising ? "candle-body-up" : "candle-body-down"} />
              <rect x={point.x - chart.bodyWidth / 2} y={point.volumeY} width={chart.bodyWidth} height={point.volumeHeight} className={point.rising ? "volume-up" : "volume-down"} />
            </g>)}
            {[0, Math.floor((candles.length - 1) / 2), candles.length - 1].filter((v, i, a) => a.indexOf(v) === i).map((index) => <text key={index} x={chart.points[index].x} y={chart.height - 8} textAnchor="middle" className="chart-axis-label">{timestamp(candles[index].timestamp)}</text>)}
          </svg>
        ) : <div className="chart-empty"><span>⌁</span><strong>{busy ? "Fetching verified market data…" : "Your chart will appear here"}</strong><p>Choose a timeframe and load historical NIFTY 50 candles from Angel One.</p><button className="outline-btn" type="button" onClick={() => void loadCandles()} disabled={busy}>{busy ? "Loading…" : "Load 5-minute chart"}</button></div>}
      </div>
      {latest && <div className="candle-details"><span>O <b>{price(latest.open)}</b></span><span>H <b>{price(latest.high)}</b></span><span>L <b>{price(latest.low)}</b></span><span>C <b>{price(latest.close)}</b></span><span>VOL <b>{price(latest.volume)}</b></span></div>}
      {message && <div className="notice" role="status">{message}{message.toLowerCase().includes("not connected") && <button className="outline-btn" type="button" onClick={onReconnect}>Reconnect Angel One</button>}</div>}
      {fetchedAt && <p className="chart-footnote">Fetched {new Date(fetchedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · Historical data, not a streaming feed.</p>}
      <details className="quote-details"><summary>Advanced · Test latest quote snapshot</summary><button className="refresh-btn" type="button" onClick={() => void loadQuote()}>Fetch quote snapshot</button>{quote !== null && <pre className="angel-data-result">{JSON.stringify(quote, null, 2)}</pre>}</details>
      <p className="chart-footnote">Paper trading only. This chart does not place orders or generate guaranteed trading signals.</p>
    </section>
  );
}
