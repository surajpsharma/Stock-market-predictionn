"use client";

import { useRef, useState } from "react";
import { analyze, buildSeries, quantityFor, RULES, type Analysis, type Candle, type Mode } from "./analysis-engine";
import { fetchCandles, findStock, istStamp, money, NIFTY_STOCKS, type Instrument } from "./trader/data";

type Tab = "intraday" | "delivery" | "fno";
type Row = { name: string; instrument?: Instrument; result?: Analysis; candles?: Candle[]; live?: boolean; error?: string };
type OptionPlan = { contract: string; expiry: string; strike: number; lot: number; entry: number; stop: number; target: number; capital: number; maxLoss: number; asOf: string };

const when = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

/** Long CE for the upside, long PE for the downside. Options are never sold. */
async function planOption(row: Row, kind: "CE" | "PE"): Promise<OptionPlan> {
  const spot = row.result!.lastClose;
  const params = new URLSearchParams({ q: row.name, exchange: "NFO", segment: "options", optionType: kind, near: String(spot) });
  const response = await fetch(`/api/instruments?${params}`);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "No option contracts found.");
  const rows = (result.instruments as Instrument[]).filter((r) => r.expiry_date);
  const today = istStamp(new Date()).slice(0, 10);
  // Skip same-day expiry: premium decay there is extreme.
  const expiry = rows.map((r) => r.expiry_date!).filter((d) => d > today).sort()[0];
  const contract = rows.filter((r) => r.expiry_date === expiry)
    .sort((a, b) => Math.abs(a.strike_price! - spot) - Math.abs(b.strike_price! - spot))[0];
  if (!contract) throw new Error("No ATM option contract found for this underlying.");
  const candles = await fetchCandles(contract, "FIVE_MINUTE", 7);
  const recent = candles.slice(-30);
  if (recent.length < 30 || recent.filter((c) => c.volume > 0).length < 25) throw new Error(`${contract.symbol}: not enough liquidity or data, so no levels are given.`);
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
  const lines = plan ? ([["Entry", plan.entry, "#a86a12"], ["Stop", plan.stop, "#c23b32"], ["Target", plan.target, "#12805c"]] as const) : [];
  return (
    <svg viewBox="0 0 560 240" role="img" aria-label={`${row.name} candlestick chart`} style={{ width: "100%", height: "auto" }}>
      {candles.map((c, i) => {
        const x = 4 + i * 6.3, color = c.close >= c.open ? "#12805c" : "#c23b32";
        return <g key={c.timestamp} stroke={color} fill={color}>
          <line x1={x + 2} x2={x + 2} y1={y(c.high)} y2={y(c.low)} />
          <rect x={x} width={4} y={y(Math.max(c.open, c.close))} height={Math.max(1, Math.abs(y(c.open) - y(c.close)))} />
        </g>;
      })}
      <polyline fill="none" stroke="#3569c9" strokeWidth="1.5" points={ema.map((v, i) => `${6 + i * 6.3},${y(v)}`).join(" ")} />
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
    if (!names.length) { setStatus("Enter at least one symbol."); return; }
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
        return { name, error: reason instanceof Error ? reason.message : "Analysis failed." };
      }
    };
    for (const name of names) {
      if (stop.current) break;
      setStatus(`Analyzing: ${name} (${done + 1}/${names.length})`);
      const row = await one(name);
      done += 1;
      setRows((current) => [...current, row]);
      if (row.error) { failed.push(name); streak += 1; } else streak = 0;
      if (streak >= 5) { setStatus(`Stopped: ${row.error}`); setBusy(false); return; }
    }
    let stillFailed = failed.length;
    for (const name of failed) {
      if (stop.current) break;
      setStatus(`Trying again: ${name}`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const row = await one(name);
      if (!row.error) stillFailed -= 1;
      setRows((current) => current.map((r) => (r.name === name ? row : r)));
    }
    setStatus(`${done - stillFailed} analyzed${stillFailed ? `, no data for ${stillFailed}` : ""}.`);
    setBusy(false);
  }

  async function loadOption(row: Row, kind: "CE" | "PE") {
    setOption({ name: row.name, kind, loading: true });
    try { setOption({ name: row.name, kind, plan: await planOption(row, kind) }); }
    catch (reason) { setOption({ name: row.name, kind, error: reason instanceof Error ? reason.message : "Could not build the option plan." }); }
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
      <p className="notice">{tab === "delivery" ? "Daily candles. BUY only, hold up to 20 trading days." : tab === "intraday" ? "5-minute candles. BUY or SELL, exit by 15:15." : "5-minute signal on the underlying: CE for up, PE for down (option buying only). In F&O you can lose the whole premium."}</p>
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
          if (!r.result) return <tr key={r.name}><td><strong>{r.name}</strong></td><td colSpan={7} className="row-error">{r.error}</td></tr>;
          const { verdict, levels, history, lastTime } = r.result;
          const show = verdict !== "WAIT" && r.live;
          const wait = r.live ? r.result.pending : null;
          const plan = show ? levels! : wait;
          return <tr key={r.name}>
            <td><strong>{r.name}</strong><span className="symbol">{when(lastTime)}</span></td>
            <td><span className={"scanner-freshness " + (show ? "fresh" : "closed")}>{r.live ? verdict : "OLD DATA"}</span></td>
            <td className={wait ? "muted" : ""}>{plan ? `${wait ? (wait.side === "BUY" ? "Above " : "Below ") : ""}${money.format(plan.entry)}` : "—"}</td>
            <td className={wait ? "muted" : ""}>{plan ? money.format(plan.stop) : "—"}</td>
            <td className={wait ? "muted" : ""}>{plan ? money.format(plan.target) : "—"}</td>
            <td className={wait ? "muted" : ""}>{plan && tab !== "fno" ? quantityFor(Number(capital), Number(riskPercent), plan, 1) : "—"}</td>
            <td>{history && history.samples >= RULES.minSamples ? `${history.winRate.toFixed(0)}% win · ${history.averageR.toFixed(2)}R · ${history.samples} trades` : history ? `Too little data (${history.samples})` : "—"}</td>
            <td><button type="button" className="refresh-btn" onClick={() => { setSelected(r.name); setOption(null); }}>Chart</button></td>
          </tr>;
        })}
      </tbody></table></div>}
      {rows.some((r) => r.live && r.result?.pending) && <p className="notice">Grey rows are not signals yet. &quot;Above&quot; or &quot;Below&quot; is the price to wait for: once a candle closes past it, Analyze again and trade only if it shows BUY or SELL.</p>}
      {current && <div className="scanner-results">
        <h3>{current.name} · {current.live ? current.result!.verdict : "old data"}</h3>
        <Chart row={current} />
        <ul>{current.result!.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        {current.result!.verdict !== "WAIT" && current.live && <p className="notice"><strong>Exit:</strong> at stop-loss or target, whichever comes first. {mode === "intraday" ? "Otherwise exit at 15:15." : "Otherwise exit after 20 trading days."} If the price has moved far from entry, skip the trade.</p>}
        {mode === "intraday" && current.live && current.result!.verdict === "WAIT" && !current.result!.entryClosed && <div className="notice">
          <strong>Above:</strong> if a 5-min candle closes above {money.format(current.result!.watch.above)}, look at the {tab === "fno" ? "CE" : "BUY"} side.<br />
          <strong>Below:</strong> if it closes below {money.format(current.result!.watch.below)}, look at the {tab === "fno" ? "PE" : "SELL"} side.<br />
          <span className="symbol">These are only levels, not an entry yet. Analyze again after a level breaks.</span>
        </div>}
        {tab === "fno" && (["CE", "PE"] as const).map((kind) => <button key={kind} type="button" className="submit-btn" onClick={() => loadOption(current, kind)} disabled={busy || option?.loading}>{option?.loading && option.kind === kind ? "Searching…" : kind === "CE" ? "View CE (up)" : "View PE (down)"}</button>)}
        {option?.name === current.name && option.error && <p className="notice error">{option.error}</p>}
        {option?.name === current.name && option.plan && <div className="notice">
          {current.result!.verdict !== (option.kind === "CE" ? "BUY" : "SELL") || !current.live || current.result!.entryClosed
            ? <><span className="negative">There is no {option.kind} signal right now; this is for information only.</span><br /></> : null}
          <strong>{option.plan.contract}</strong> · expiry {option.plan.expiry} · lot {option.plan.lot}<br />
          Premium entry {money.format(option.plan.entry)} · SL {money.format(option.plan.stop)} · Target {money.format(option.plan.target)}<br />
          1 lot capital {money.format(option.plan.capital)} · loss at SL {money.format(option.plan.maxLoss)} (can be larger on a gap)<br />
          {option.plan.maxLoss > (Number(capital) * Number(riskPercent)) / 100 && <span className="negative">Even 1 lot is above your risk limit: BLOCK.</span>}
          <span className="symbol">Data: {when(option.plan.asOf)}. No history test has been run on the option premium.</span>
        </div>}
      </div>}
      <p className="symbol">These are rule-based signals, not a guarantee or investment advice. History numbers show this rule on this stock’s past candles (after 0.1% cost); the future may differ.</p>
    </section>
  );
}
