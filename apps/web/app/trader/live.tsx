"use client";

import { useEffect, useRef, useState } from "react";
import { dayTrades, RULES, type Candle, type LiveTrade } from "../analysis-engine";
import { errorText, fetchCandles, fetchQuotes, findStock, money, type Instrument } from "./data";
import { marketOpen } from "./engine";

const BAR = 300000;
const time = (value: string) => new Date(value).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const stamp = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

/** Adds a live price to the candle of its 5-minute slot, starting a new candle when the slot changes. */
function withPrice(candles: Candle[], price: number, now: number): Candle[] {
  const start = Math.floor(now / BAR) * BAR; // IST is +05:30, so 5-minute slots line up with UTC
  const last = candles[candles.length - 1];
  if (!last || Date.parse(last.timestamp) < start) {
    return [...candles, { timestamp: new Date(start).toISOString(), open: price, high: price, low: price, close: price, volume: 0 }];
  }
  return [...candles.slice(0, -1), { ...last, high: Math.max(last.high, price), low: Math.min(last.low, price), close: price }];
}

function Chart({ candles, trades, forming }: { candles: Candle[]; trades: LiveTrade[]; forming: boolean }) {
  const offset = Math.max(0, candles.length - 60);
  const shown = candles.slice(offset);
  const trade = trades.at(-1);
  const open = trade && !trade.exitReason ? trade : undefined;
  const lines = open ? ([["Entry", open.plan.entry, "#e8c268"], ["Stop", open.plan.stop, "#f06a6a"], ["Target", open.plan.target, "#4fd18b"]] as const) : [];
  const values = shown.flatMap((c) => [c.high, c.low]).concat(lines.map((l) => l[1]));
  const max = Math.max(...values), min = Math.min(...values);
  const y = (price: number) => 24 + ((max - price) / (max - min || 1)) * 312;
  const x = (index: number) => 6 + (index - offset) * 5.8;
  const tag = (index: number, label: string, color: string, below: boolean) => index >= offset && (
    <g key={`${label}-${index}`}>
      <text x={x(index) + 2} y={below ? y(candles[index].low) + 16 : y(candles[index].high) - 7} fill={color} fontSize="12" fontWeight="700" textAnchor="middle">{label}</text>
    </g>
  );
  return (
    <svg viewBox="0 0 400 370" role="img" aria-label="Live candlestick chart" style={{ width: "100%", height: "auto" }}>
      {shown.map((c, i) => {
        const at = x(offset + i), color = c.close >= c.open ? "#4fd18b" : "#f06a6a";
        const live = forming && offset + i === candles.length - 1;
        return <g key={c.timestamp} stroke={color} fill={color} opacity={live ? 0.65 : 1}>
          <line x1={at + 2} x2={at + 2} y1={y(c.high)} y2={y(c.low)} />
          <rect x={at} width={4} y={y(Math.max(c.open, c.close))} height={Math.max(1, Math.abs(y(c.open) - y(c.close)))} />
        </g>;
      })}
      {lines.map(([label, price, color]) => <g key={label}>
        <line x1="0" x2="400" y1={y(price)} y2={y(price)} stroke={color} strokeDasharray="5 4" />
        <text x="398" y={y(price) - 3} fill={color} fontSize="11" textAnchor="end">{label} {price.toFixed(1)}</text>
      </g>)}
      {trades.map((t) => <g key={t.entryIndex}>
        {tag(t.entryIndex, t.side === "BUY" ? "▲B" : "▼S", "#e8c268", t.side === "BUY")}
        {t.exitIndex !== undefined && tag(t.exitIndex, "✕", t.exitReason === "target" ? "#4fd18b" : "#f06a6a", t.side === "SELL")}
      </g>)}
      {shown.length > 0 && <text x="0" y="366" fill="#8b9bb0" fontSize="11">{time(shown[0].timestamp)}</text>}
      {shown.length > 0 && <text x="398" y="366" fill="#8b9bb0" fontSize="11" textAnchor="end">{time(shown[shown.length - 1].timestamp)}</text>}
    </svg>
  );
}

const exitText = { stop: "Stop-loss laga", target: "Target mila", time: "Time exit (15:15)" };

export default function LiveChart() {
  const [symbol, setSymbol] = useState("RELIANCE");
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [updated, setUpdated] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const announced = useRef("");

  async function start() {
    setBusy(true); setMessage(""); setInstrument(null); setCandles([]); setUpdated(0);
    announced.current = "";
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission().catch(() => undefined);
      const found = await findStock(symbol.trim().toUpperCase().replace(/-EQ$/, ""));
      setCandles(await fetchCandles(found, "FIVE_MINUTE", 10, true));
      setInstrument(found);
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  // Price every 3 seconds; exchange candles every 30 seconds to correct the ones built from prices.
  useEffect(() => {
    if (!instrument) return;
    let active = true, running = false, history = Date.now();
    const timer = window.setInterval(async () => {
      if (running || !marketOpen()) return;
      running = true;
      try {
        if (Date.now() - history >= 30000) {
          history = Date.now();
          const fresh = await fetchCandles(instrument, "FIVE_MINUTE", 10, true);
          if (active) setCandles(fresh);
        }
        const price = (await fetchQuotes([instrument.symbol_token])).get(instrument.symbol_token)?.ltp;
        if (active && price) {
          setCandles((current) => withPrice(current, price, Date.now()));
          setUpdated(Date.now());
          setMessage("");
        }
      } catch (reason) {
        if (active) setMessage(`Live data ruka: ${errorText(reason)}`);
      } finally {
        running = false;
      }
    }, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [instrument]);

  const last = candles[candles.length - 1];
  const forming = Boolean(last) && Date.parse(last.timestamp) + BAR > Date.now();
  const closed = forming ? candles.slice(0, -1) : candles;
  const trades = dayTrades(closed, forming ? last : undefined);
  const trade = trades.at(-1);
  const state = !trade ? "" : `${instrument?.symbol} ${trade.entryIndex} ${trade.exitReason ?? "open"}`;
  const live = marketOpen() && Date.now() - updated < 15000;

  useEffect(() => {
    if (!state || !trade || !live || announced.current === state) return;
    announced.current = state;
    navigator.vibrate?.(300);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification("BharatTrader", { body: trade.exitReason ? `${instrument!.symbol}: EXIT. ${exitText[trade.exitReason]}.` : `${instrument!.symbol}: ${trade.side} entry ${money.format(trade.plan.entry)}.` });
    }
  }, [state, live]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="module scanner-panel" aria-label="Live chart">
      <div className="scanner-filters">
        <label>NSE stock ya NIFTY / BANKNIFTY<input value={symbol} onChange={(e) => setSymbol(e.target.value)} /></label>
        <button type="button" className="submit-btn" onClick={() => void start()} disabled={busy}>{busy ? "Ruko…" : "Live chart chalao"}</button>
      </div>
      {message && <p className="notice error" role="alert">{message}</p>}
      {instrument && last && <>
        <h3>{instrument.symbol} · {money.format(last.close)}</h3>
        <p className="symbol" role="status">{live ? `● LIVE · ${new Date(updated).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })}`
          : marketOpen() ? "Live bhav ka intezaar…" : `Market band hai. Aakhri candle ${stamp(last.timestamp)}.`} · 5-min candle</p>
        <p className="notice" role="alert">
          {!trade ? "WAIT: aaj abhi tak koi entry nahi. Candle band hone par signal check hota hai (09:30 se 14:45)."
            : trade.exitReason ? <><strong>EXIT: {exitText[trade.exitReason]}</strong> · {trade.side} {money.format(trade.plan.entry)} se {money.format(trade.exitPrice!)}. Naye signal ka intezaar.</>
            : <><strong>{trade.side} chalu</strong> ({trade.trigger}) · Entry {money.format(trade.plan.entry)} · Stop {money.format(trade.plan.stop)} · Target {money.format(trade.plan.target)}. Stop, target ya 15:15 par exit.</>}
        </p>
        {closed.length > RULES.warmup && <Chart candles={candles} trades={trades} forming={forming} />}
        <p className="symbol">▲B = BUY entry, ▼S = SELL entry, ✕ = exit. Halki candle abhi ban rahi hai. Ye rule ka signal hai, guarantee nahi; koi real order nahi lagta. Screen khuli rakhein.</p>
      </>}
    </section>
  );
}
