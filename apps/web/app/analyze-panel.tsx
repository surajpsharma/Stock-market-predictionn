"use client";

import { useRef, useState } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { analyze, buildSeries, quantityFor, RULES, type Analysis, type Candle, type Mode } from "./analysis-engine";

type Tab = "intraday" | "delivery" | "fno";
type Instrument = { exchange: string; symbol: string; name: string | null; symbol_token: string; lot_size: number; expiry_date: string | null; strike_price: number | null };
type Row = { name: string; instrument?: Instrument; result?: Analysis; candles?: Candle[]; live?: boolean; error?: string };
type OptionPlan = { contract: string; expiry: string; strike: number; lot: number; entry: number; stop: number; target: number; capital: number; maxLoss: number; asOf: string };

const NIFTY_STOCKS = "RELIANCE, HDFCBANK, ICICIBANK, INFY, TCS, SBIN, BHARTIARTL, ITC, LT, AXISBANK, KOTAKBANK, HINDUNILVR, BAJFINANCE, MARUTI, SUNPHARMA, TITAN, ASIANPAINT, ULTRACEMCO, NTPC, POWERGRID";
const INDICES: Record<string, string> = { NIFTY: "99926000", BANKNIFTY: "99926009" };
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const when = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

let supabase: SupabaseClient | null = null;
function client() {
  supabase ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  return supabase;
}

function istStamp(date: Date) {
  return date.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16);
}

async function fetchCandles(instrument: Instrument, interval: "FIVE_MINUTE" | "ONE_DAY", days: number): Promise<Candle[]> {
  const { data } = await client().auth.getSession();
  if (!data.session) throw new Error("Dobara sign in karein.");
  const now = new Date();
  const response = await fetch("/api/angel-one/market-data", {
    method: "POST",
    headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "candles", exchange: instrument.exchange, symbolToken: instrument.symbol_token, interval,
      fromDate: istStamp(new Date(now.getTime() - days * 86400000)), toDate: istStamp(now) }),
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Candle data nahi mila.");
  const candles = (result.candles ?? []) as Candle[];
  // Drop the candle that is still forming.
  if (interval === "FIVE_MINUTE") return candles.filter((c) => Date.parse(c.timestamp) + 300000 <= now.getTime());
  const today = istStamp(now).slice(0, 10);
  const closed = istStamp(now).slice(11) >= "15:30";
  return candles.filter((c) => closed || c.timestamp.slice(0, 10) !== today);
}

async function findStock(name: string): Promise<Instrument> {
  if (INDICES[name]) return { exchange: "NSE", symbol: name, name, symbol_token: INDICES[name], lot_size: 1, expiry_date: null, strike_price: null };
  const params = new URLSearchParams({ q: name, exchange: "NSE", segment: "equity", limit: "50" });
  const response = await fetch(`/api/instruments?${params}`);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Instrument search fail.");
  const found = (result.instruments as Instrument[]).find((r) => r.symbol.toUpperCase() === `${name}-EQ`);
  if (!found) throw new Error("NSE equity symbol nahi mila.");
  return found;
}

/** Long CE for the upside, long PE for the downside. Options are never sold. */
async function planOption(row: Row, kind: "CE" | "PE"): Promise<OptionPlan> {
  const spot = row.result!.lastClose;
  const params = new URLSearchParams({ q: row.name, exchange: "NFO", segment: "options", optionType: kind, near: String(spot) });
  const response = await fetch(`/api/instruments?${params}`);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Option contracts nahi mile.");
  const rows = (result.instruments as Instrument[]).filter((r) => r.expiry_date);
  const today = istStamp(new Date()).slice(0, 10);
  // Skip same-day expiry: premium decay there is extreme.
  const expiry = rows.map((r) => r.expiry_date!).filter((d) => d > today).sort()[0];
  const contract = rows.filter((r) => r.expiry_date === expiry)
    .sort((a, b) => Math.abs(a.strike_price! - spot) - Math.abs(b.strike_price! - spot))[0];
  if (!contract) throw new Error("Is underlying ka ATM option contract nahi mila.");
  const candles = await fetchCandles(contract, "FIVE_MINUTE", 7);
  const recent = candles.slice(-30);
  if (recent.length < 30 || recent.filter((c) => c.volume > 0).length < 25) throw new Error(`${contract.symbol}: liquidity/data kam hai, isliye koi level nahi diya.`);
  const series = buildSeries(candles);
  const entry = candles[candles.length - 1].close;
  const risk = Math.min(series.atr[series.atr.length - 1] * RULES.stopAtr, entry * 0.3);
  return { contract: contract.symbol, expiry: expiry!, strike: contract.strike_price!, lot: contract.lot_size, entry,
    stop: entry - risk, target: entry + risk * RULES.rewardR, capital: entry * contract.lot_size, maxLoss: risk * contract.lot_size, asOf: candles[candles.length - 1].timestamp };
}

function Chart({ row }: { row: Row }) {
  const candles = row.candles!.slice(-80);
  const plan = row.result!.levels;
  const ema = buildSeries(row.candles!).ema20.slice(-80);
  const values = candles.flatMap((c) => [c.high, c.low]).concat(plan ? [plan.stop, plan.target] : []);
  const max = Math.max(...values), min = Math.min(...values);
  const y = (price: number) => 10 + ((max - price) / (max - min || 1)) * 220;
  const lines = plan ? ([["Entry", plan.entry, "#e8c268"], ["Stop", plan.stop, "#f06a6a"], ["Target", plan.target, "#4fd18b"]] as const) : [];
  return (
    <svg viewBox="0 0 560 240" role="img" aria-label={`${row.name} candlestick chart`} style={{ width: "100%", height: "auto" }}>
      {candles.map((c, i) => {
        const x = 4 + i * 6.3, color = c.close >= c.open ? "#4fd18b" : "#f06a6a";
        return <g key={c.timestamp} stroke={color} fill={color}>
          <line x1={x + 2} x2={x + 2} y1={y(c.high)} y2={y(c.low)} />
          <rect x={x} width={4} y={y(Math.max(c.open, c.close))} height={Math.max(1, Math.abs(y(c.open) - y(c.close)))} />
        </g>;
      })}
      <polyline fill="none" stroke="#6ea8fe" strokeWidth="1.5" points={ema.map((v, i) => `${6 + i * 6.3},${y(v)}`).join(" ")} />
      {lines.map(([label, price, color]) => <g key={label}>
        <line x1="0" x2="560" y1={y(price)} y2={y(price)} stroke={color} strokeDasharray="5 4" />
        <text x="508" y={y(price) - 3} fill={color} fontSize="11">{label}</text>
      </g>)}
    </svg>
  );
}

export default function AnalyzePanel({ onConnect }: { onConnect: () => void }) {
  const [tab, setTab] = useState<Tab>("intraday");
  const [symbols, setSymbols] = useState(NIFTY_STOCKS);
  const [capital, setCapital] = useState("100000");
  const [riskPercent, setRiskPercent] = useState("1");
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [option, setOption] = useState<{ name: string; kind: "CE" | "PE"; plan?: OptionPlan; error?: string; loading?: boolean } | null>(null);
  const stop = useRef(false);

  const mode: Mode = tab === "delivery" ? "delivery" : "intraday";

  function switchTab(next: Tab) {
    setTab(next); setRows([]); setSelected(null); setOption(null); setStatus("");
    if (next === "fno") setSymbols("NIFTY, BANKNIFTY, RELIANCE, HDFCBANK, ICICIBANK, INFY, TCS, SBIN");
    else if (tab === "fno") setSymbols(NIFTY_STOCKS);
  }

  async function run() {
    const names = [...new Set(symbols.toUpperCase().split(/[,\s]+/).map((v) => v.replace(/-EQ$/, "")).filter(Boolean))].slice(0, 50);
    if (!names.length) { setStatus("Kam se kam ek symbol likhein."); return; }
    stop.current = false; setBusy(true); setRows([]); setSelected(null); setOption(null);
    let done = 0, streak = 0;
    const failed: string[] = [];
    const one = async (name: string): Promise<Row> => {
      try {
        const instrument = await findStock(name);
        const candles = await fetchCandles(instrument, mode === "intraday" ? "FIVE_MINUTE" : "ONE_DAY", mode === "intraday" ? 60 : 1500);
        const result = analyze(candles, mode);
        const live = mode === "delivery" || Date.now() - Date.parse(result.lastTime) < 11 * 60000;
        return { name, instrument, candles, result, live };
      } catch (reason) {
        return { name, error: reason instanceof Error ? reason.message : "Analysis fail." };
      }
    };
    for (const name of names) {
      if (stop.current) break;
      setStatus(`Analyze ho raha hai: ${name} (${done + 1}/${names.length})`);
      const row = await one(name);
      done += 1;
      setRows((current) => [...current, row]);
      if (row.error) { failed.push(name); streak += 1; } else streak = 0;
      if (streak >= 5) { setStatus(`Ruk gaya: ${row.error}`); setBusy(false); return; }
    }
    let stillFailed = failed.length;
    for (const name of failed) {
      if (stop.current) break;
      setStatus(`Dobara koshish: ${name}`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const row = await one(name);
      if (!row.error) stillFailed -= 1;
      setRows((current) => current.map((r) => (r.name === name ? row : r)));
    }
    setStatus(`${done - stillFailed} analyze hue${stillFailed ? `, ${stillFailed} ka data nahi mila` : ""}.`);
    setBusy(false);
  }

  async function loadOption(row: Row, kind: "CE" | "PE") {
    setOption({ name: row.name, kind, loading: true });
    try { setOption({ name: row.name, kind, plan: await planOption(row, kind) }); }
    catch (reason) { setOption({ name: row.name, kind, error: reason instanceof Error ? reason.message : "Option plan nahi bana." }); }
  }

  const rank = (r: Row) => (r.result && r.result.verdict !== "WAIT" && r.live ? 1 + Math.max(-0.9, r.result.history?.averageR ?? 0) : r.result ? -2 : -3);
  const sorted = [...rows].sort((a, b) => rank(b) - rank(a));
  const current = rows.find((r) => r.name === selected && r.result);

  return (
    <section className="module scanner-panel" aria-label="Analyze">
      <div className="module-head"><span className="number">ANALYZE · PAPER RESEARCH</span><span className="status">No live orders</span></div>
      <div className="auth-tabs">
        {(["intraday", "delivery", "fno"] as const).map((t) => <button key={t} type="button" className={tab === t ? "tab active" : "tab"} onClick={() => switchTab(t)} disabled={busy}>{t === "fno" ? "F&O" : t === "intraday" ? "Intraday" : "Delivery"}</button>)}
      </div>
      <p className="notice">{tab === "delivery" ? "Daily candles. Sirf BUY, hold max 20 trading din." : tab === "intraday" ? "5-minute candles. BUY ya SELL, 15:15 tak exit." : "Underlying ka 5-minute signal; upar ke liye CE, neeche ke liye PE (sirf option kharidna). F&O mein poora premium doobne ka risk hai."}</p>
      <div className="scanner-filters">
        <label>Stocks (max 50)<input value={symbols} onChange={(e) => setSymbols(e.target.value)} /></label>
        <label>Virtual capital (₹)<input type="number" min="1000" value={capital} onChange={(e) => setCapital(e.target.value)} /></label>
        <label>Risk per trade (%)<input type="number" min="0.1" max="5" step="0.1" value={riskPercent} onChange={(e) => setRiskPercent(e.target.value)} /></label>
        <button type="button" className="submit-btn" onClick={run} disabled={busy}>{busy ? "Analyzing…" : "Analyze"}</button>
        {busy && <button type="button" className="refresh-btn" onClick={() => { stop.current = true; }}>Stop</button>}
        <button type="button" className="refresh-btn" onClick={onConnect} disabled={busy}>Angel One connect</button>
      </div>
      {status && <p className="notice" role="status">{status}</p>}
      {rows.length > 0 && <div className="market-table-wrap"><table className="market-table"><thead><tr><th>Stock</th><th>Signal</th><th>Entry</th><th>Stop-loss</th><th>Target</th><th>Qty</th><th>History</th><th></th></tr></thead><tbody>
        {sorted.map((r) => {
          if (!r.result) return <tr key={r.name}><td><strong>{r.name}</strong></td><td colSpan={7}>{r.error}</td></tr>;
          const { verdict, levels, history, lastTime } = r.result;
          const show = verdict !== "WAIT" && r.live;
          return <tr key={r.name}>
            <td><strong>{r.name}</strong><span className="symbol">{when(lastTime)}</span></td>
            <td><span className={"scanner-freshness " + (show ? "fresh" : "closed")}>{r.live ? verdict : "PURANA DATA"}</span></td>
            <td>{show ? money.format(levels!.entry) : "—"}</td>
            <td>{show ? money.format(levels!.stop) : "—"}</td>
            <td>{show ? money.format(levels!.target) : "—"}</td>
            <td>{show && tab !== "fno" ? quantityFor(Number(capital), Number(riskPercent), levels!, 1) : "—"}</td>
            <td>{history && history.samples >= RULES.minSamples ? `${history.winRate.toFixed(0)}% win · ${history.averageR.toFixed(2)}R · ${history.samples} trades` : history ? `Kam data (${history.samples})` : "—"}</td>
            <td><button type="button" className="refresh-btn" onClick={() => { setSelected(r.name); setOption(null); }}>Chart</button></td>
          </tr>;
        })}
      </tbody></table></div>}
      {current && <div className="scanner-results">
        <h3>{current.name} · {current.live ? current.result!.verdict : "purana data"}</h3>
        <Chart row={current} />
        <ul>{current.result!.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        {current.result!.verdict !== "WAIT" && current.live && <p className="notice"><strong>Exit:</strong> stop-loss ya target jo pehle lage. {mode === "intraday" ? "Warna 15:15 par nikal jayein." : "Warna 20 trading din baad nikal jayein."} Entry level se price door ja chuka ho to trade chhod dein.</p>}
        {mode === "intraday" && current.live && current.result!.verdict === "WAIT" && !current.result!.entryClosed && <div className="notice">
          <strong>Upar:</strong> 5-min candle {money.format(current.result!.watch.above)} ke upar band ho to {tab === "fno" ? "CE" : "BUY"} side dekhein.<br />
          <strong>Neeche:</strong> {money.format(current.result!.watch.below)} ke neeche band ho to {tab === "fno" ? "PE" : "SELL"} side dekhein.<br />
          <span className="symbol">Ye sirf level hain, abhi entry nahi. Level tootne par dobara Analyze karein.</span>
        </div>}
        {tab === "fno" && (["CE", "PE"] as const).map((kind) => <button key={kind} type="button" className="submit-btn" onClick={() => loadOption(current, kind)} disabled={busy || option?.loading}>{option?.loading && option.kind === kind ? "Dhoondh rahe hain…" : kind === "CE" ? "CE (upar) dekhein" : "PE (neeche) dekhein"}</button>)}
        {option?.name === current.name && option.error && <p className="notice error">{option.error}</p>}
        {option?.name === current.name && option.plan && <div className="notice">
          {current.result!.verdict !== (option.kind === "CE" ? "BUY" : "SELL") || !current.live || current.result!.entryClosed
            ? <><span className="negative">Abhi {option.kind} ka signal nahi hai, ye sirf jaankari ke liye hai.</span><br /></> : null}
          <strong>{option.plan.contract}</strong> · expiry {option.plan.expiry} · lot {option.plan.lot}<br />
          Premium entry {money.format(option.plan.entry)} · SL {money.format(option.plan.stop)} · Target {money.format(option.plan.target)}<br />
          1 lot capital {money.format(option.plan.capital)} · SL par loss {money.format(option.plan.maxLoss)} (gap par zyada ho sakta hai)<br />
          {option.plan.maxLoss > (Number(capital) * Number(riskPercent)) / 100 && <span className="negative">Ye 1 lot bhi aapki risk limit se bada hai: BLOCK.</span>}
          <span className="symbol">Data: {when(option.plan.asOf)}. Option premium par history test nahi hua hai.</span>
        </div>}
      </div>}
      <p className="symbol">Ye rule-based signals hain, guarantee ya investment advice nahi. History ke numbers isi stock ke purane candles par isi rule ke hain (0.1% cost kaat kar); aage waisa hi hoga, ye zaroori nahi.</p>
    </section>
  );
}
