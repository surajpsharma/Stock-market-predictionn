"use client";

import { useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { runHistoricalBacktest, runMonteCarlo, type BacktestReport, type BacktestStrategy, type MonteCarloReport } from "./backtesting-engine";
import type { StrategyCandle } from "./strategy-engine";

type Instrument = {
  exchange: string;
  symbol: string;
  name: string | null;
  segment: string;
  symbol_token: string;
};

let supabase: ReturnType<typeof createClient> | null = null;
function client() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase authentication is not configured.");
  if (!supabase) supabase = createClient(url, key);
  return supabase;
}

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const pct = (value: number) => `${value.toFixed(2)}%`;
function dateValue(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function formatDate(value: string) {
  return new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

export default function BacktestingLab() {
  const [query, setQuery] = useState("RELIANCE");
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [selectedToken, setSelectedToken] = useState("");
  const [fromDate, setFromDate] = useState(() => dateValue(new Date(Date.now() - 14 * 86400000)));
  const [toDate, setToDate] = useState(() => dateValue(new Date(Date.now() - 86400000)));
  const [strategy, setStrategy] = useState<BacktestStrategy>("all");
  const [capital, setCapital] = useState("100000");
  const [riskPercent, setRiskPercent] = useState("1");
  const [allocation, setAllocation] = useState("25");
  const [riskReward, setRiskReward] = useState("2");
  const [costBps, setCostBps] = useState("20");
  const [busy, setBusy] = useState(false);
  const [searchBusy, setSearchBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [report, setReport] = useState<BacktestReport | null>(null);
  const [monteCarlo, setMonteCarlo] = useState<MonteCarloReport | null>(null);

  async function searchInstruments() {
    setSearchBusy(true); setError(""); setInfo(""); setReport(null); setMonteCarlo(null);
    try {
      const params = new URLSearchParams({ q: query.trim(), exchange: "NSE", segment: "equity", limit: "20" });
      const response = await fetch(`/api/instruments?${params}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Instrument search failed.");
      const rows = (result.instruments ?? []) as Instrument[];
      setInstruments(rows);
      setSelectedToken(rows[0]?.symbol_token ?? "");
      setInfo(rows.length ? `Found ${rows.length} NSE equity contracts. Choose one instrument.` : "No NSE equity contract found.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Instrument search failed.");
    } finally { setSearchBusy(false); }
  }

  async function runBacktest() {
    setBusy(true); setError(""); setInfo(""); setReport(null); setMonteCarlo(null);
    try {
      const selected = instruments.find((item) => item.symbol_token === selectedToken);
      if (!selected) throw new Error("Search and select an NSE equity instrument first.");
      const start = new Date(`${fromDate}T00:00:00+05:30`).getTime();
      const endDay = new Date(`${toDate}T00:00:00+05:30`).getTime();
      const lastSessionClose = endDay + (15 * 60 + 30) * 60 * 1000;
      const days = (endDay - start) / 86400000;
      if (!Number.isFinite(start) || !Number.isFinite(endDay) || endDay < start || days > 30 || lastSessionClose > Date.now()) {
        throw new Error("Choose a valid historical date range of up to 30 days, ending after the selected day's 15:30 IST session close.");
      }
      const { data, error: authError } = await client().auth.getSession();
      const accessToken = data.session?.access_token;
      if (authError || !accessToken) throw new Error("Please sign in again before running a backtest.");
      const response = await fetch("/api/angel-one/market-data", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "candles", exchange: selected.exchange, symbolToken: selected.symbol_token,
          interval: "FIVE_MINUTE", fromDate: `${fromDate} 09:15`, toDate: `${toDate} 15:30`,
        }),
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Historical candle request failed.");
      const candles = (result.candles ?? []) as StrategyCandle[];
      if (candles.length < 20) throw new Error(`Only ${candles.length} candles were returned. Choose a wider date range or verify historical data access.`);
      const output = runHistoricalBacktest(candles, {
        strategy, startingCapital: Number(capital), riskPercent: Number(riskPercent),
        maxAllocationPercent: Number(allocation), riskReward: Number(riskReward), costBps: Number(costBps),
      });
      setReport(output);
      setMonteCarlo(output.trades.length ? runMonteCarlo(output, Number(riskPercent)) : null);
      setInfo(`Backtest completed using ${output.candleCount} historical 5-minute candles from Angel One. No orders were sent.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Backtest failed.");
    } finally { setBusy(false); }
  }

  const selectedInstrument = instruments.find((item) => item.symbol_token === selectedToken);

  function exportTrades() {
    if (!report?.trades.length) return;
    const headers = ["symbol", "strategy", "signal_at_ist", "entry_at_ist", "exit_at_ist", "quantity", "entry_price", "exit_price", "stop_loss", "target", "estimated_costs", "net_pnl", "r_multiple", "exit_reason"];
    const rows = report.trades.map((trade) => [
      selectedInstrument?.symbol ?? "NSE_EQUITY", trade.strategy, formatDate(trade.signalAt),
      formatDate(trade.entryAt), formatDate(trade.exitAt), trade.quantity, trade.entryPrice,
      trade.exitPrice, trade.stopLoss, trade.targetPrice, trade.estimatedCosts, trade.netPnl,
      trade.rMultiple, trade.exitReason,
    ]);
    const csv = [headers, ...rows].map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const blob = new Blob(["\\uFEFF", csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `bharattrader-backtest-${selectedInstrument?.symbol ?? "equity"}-${fromDate}-to-${toDate}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="module scanner-panel" aria-label="Historical backtesting lab">
      <div className="module-head"><span className="number">TIME MACHINE · HISTORICAL REPLAY</span><span className="status">Paper research only</span></div>
      <h2>Historical strategy backtest</h2>
      <p>Replay deterministic strategy rules against historical Angel One 5-minute candles. Signals use only candles available at that time; entry is modeled at the next candle open.</p>
      <div className="scanner-filters">
        <label>Search NSE equity<input value={query} onChange={(event) => setQuery(event.target.value)} maxLength={40} placeholder="e.g. RELIANCE" /></label>
        <button className="submit-btn" type="button" onClick={searchInstruments} disabled={searchBusy || query.trim().length < 2}>{searchBusy ? "Searching…" : "Search"}</button>
      </div>
      {instruments.length > 0 && <div className="scanner-filters">
        <label>Instrument<select value={selectedToken} onChange={(event) => setSelectedToken(event.target.value)}>{instruments.map((item) => <option key={item.symbol_token} value={item.symbol_token}>{item.symbol} · {item.exchange}</option>)}</select></label>
        <label>From date<input type="date" value={fromDate} max={toDate} onChange={(event) => setFromDate(event.target.value)} /></label>
        <label>To date<input type="date" value={toDate} min={fromDate} max={dateValue(new Date())} onChange={(event) => setToDate(event.target.value)} /></label>
      </div>}
      <h3>Strategy & risk assumptions</h3>
      <div className="scanner-filters">
        <label>Strategy<select value={strategy} onChange={(event) => setStrategy(event.target.value as BacktestStrategy)}><option value="all">All confirmed setups</option><option value="opening_range_breakout">Opening-range breakout</option><option value="bull_flag">Bull flag</option></select></label>
        <label>Virtual capital (₹)<input type="number" min="1" step="1000" value={capital} onChange={(event) => setCapital(event.target.value)} /></label>
        <label>Risk per trade (%)<input type="number" min="0.1" max="5" step="0.1" value={riskPercent} onChange={(event) => setRiskPercent(event.target.value)} /></label>
        <label>Max allocation (%)<input type="number" min="1" max="100" step="1" value={allocation} onChange={(event) => setAllocation(event.target.value)} /></label>
        <label>Reward / risk<input type="number" min="1" max="5" step="0.5" value={riskReward} onChange={(event) => setRiskReward(event.target.value)} /></label>
        <label>Estimated round-trip costs (bps)<input type="number" min="0" max="200" step="1" value={costBps} onChange={(event) => setCostBps(event.target.value)} /></label>
      </div>
      <button className="primary-button" type="button" onClick={runBacktest} disabled={busy || !selectedToken}>{busy ? "Replaying historical candles…" : "Run historical backtest"}</button>
      {error && <p className="notice error" role="alert">{error}</p>}
      {info && <p className="notice" role="status">{info}</p>}
      {report && <>
        <h3>Backtest results</h3>
        <div className="scanner-movers-grid">
          <div className="scanner-mover"><span>Net P&amp;L</span><strong className={report.totalNetPnl >= 0 ? "positive" : "negative"}>{money.format(report.totalNetPnl)}</strong></div>
          <div className="scanner-mover"><span>Return</span><strong className={report.returnPercent >= 0 ? "positive" : "negative"}>{pct(report.returnPercent)}</strong></div>
          <div className="scanner-mover"><span>Win rate</span><strong>{pct(report.winRate)}</strong></div>
          <div className="scanner-mover"><span>Profit factor</span><strong>{report.profitFactor === null ? "∞" : report.profitFactor.toFixed(2)}</strong></div>
          <div className="scanner-mover"><span>Closed-trade max DD</span><strong className="negative">{pct(report.maxDrawdown)}</strong></div>
          <div className="scanner-mover"><span>Average R</span><strong>{report.averageR.toFixed(2)}R</strong></div>
          <div className="scanner-mover"><span>Trades</span><strong>{report.trades.length}</strong></div>
          <div className="scanner-mover"><span>Ending equity</span><strong>{money.format(report.endingEquity)}</strong></div>
        </div>
        {monteCarlo && <>
          <h3>Time Machine · Monte Carlo (10,000 paths)</h3>
          <p className="notice">Historical trade outcomes are resampled with replacement using {monteCarlo.riskPercent}% risk per trade. Results are deterministic for the same input and are scenario analysis—not a forecast.</p>
          <div className="scanner-movers-grid">
            <div className="scanner-mover"><span>Median ending equity</span><strong>{money.format(monteCarlo.medianEndingEquity)}</strong></div>
            <div className="scanner-mover"><span>Worst 5% ending equity</span><strong className="negative">{money.format(monteCarlo.fifthPercentileEquity)}</strong></div>
            <div className="scanner-mover"><span>Best 5% ending equity</span><strong className="positive">{money.format(monteCarlo.ninetyFifthPercentileEquity)}</strong></div>
            <div className="scanner-mover"><span>Chance of ending in loss</span><strong>{pct(monteCarlo.probabilityOfLoss)}</strong></div>
            <div className="scanner-mover"><span>Median max drawdown</span><strong>{pct(monteCarlo.medianMaxDrawdown)}</strong></div>
            <div className="scanner-mover"><span>95th percentile drawdown</span><strong className="negative">{pct(monteCarlo.ninetyFifthPercentileDrawdown)}</strong></div>
          </div>
          <p className="symbol">Each path resamples {monteCarlo.tradesPerPath} historical trades. This assumes the historical trade distribution remains relevant; it does not model changing market regimes, gaps beyond the historical sample or liquidity changes.</p>
        </>}
        {report.trades.length > 0 && <button className="secondary-button" type="button" onClick={exportTrades}>Export trades CSV</button>}
        {report.trades.length ? <div className="market-table-wrap"><table className="market-table">
          <thead><tr><th>Strategy</th><th>Entry time</th><th>Exit time</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Costs</th><th>Net P&amp;L</th><th>Exit reason</th></tr></thead>
          <tbody>{report.trades.slice(0, 100).map((trade, index) => <tr key={`${trade.entryAt}-${index}`}>
            <td>{trade.strategy.replaceAll("_", " ")}</td><td>{formatDate(trade.entryAt)}</td><td>{formatDate(trade.exitAt)}</td>
            <td>{trade.quantity}</td><td>{money.format(trade.entryPrice)}</td><td>{money.format(trade.exitPrice)}</td>
            <td>{money.format(trade.estimatedCosts)}</td><td className={trade.netPnl >= 0 ? "positive" : "negative"}>{money.format(trade.netPnl)}</td>
            <td>{trade.exitReason.replaceAll("_", " ")}</td>
          </tr>)}</tbody>
        </table></div> : <p className="notice">No confirmed entries met the selected strategy and position-sizing rules in this date range.</p>}
        <p className="symbol">Showing up to 100 trades. Historical simulation excludes exact order-book fills, market impact, taxes not captured by your cost assumption, corporate actions and survivorship bias. Past results do not predict future performance.</p>
      </>}
    </section>
  );
}
