"use client";

import { useEffect, useState } from "react";
import type { Candle } from "../analysis-engine";
import { errorText, fetchCandles, fetchQuotes, findStock, money, type Instrument } from "./data";
import { checkEntry, checkRisk, cashFree, fullSessions, pastTrades, planExit, simulate, sizeTrade, verdict,
  type EntryState, type Limits, type PastTrades, type Plan, type Position, type Replay, type StopRule } from "./engine";
import { loadBook, loadLimits, openPosition, saveLimits } from "./store";

const LIMIT_FIELDS: [keyof Omit<Limits, "blocked">, string][] = [
  ["capital", "Virtual capital (₹)"], ["maxLossPerTrade", "Max loss per trade (₹)"], ["maxDailyLoss", "Max loss per day (₹)"],
  ["maxTradesPerDay", "Max trades per day"], ["maxPositionPct", "Max position (%)"], ["cashBufferPct", "Cash buffer (%)"], ["minRewardRisk", "Min reward:risk"],
];
const pct = (v: number) => `${v.toFixed(1)}%`;

export default function TradeDesk({ initialSymbol }: { initialSymbol: string }) {
  const [symbol, setSymbol] = useState(initialSymbol || "RELIANCE");
  const [stopRule, setStopRule] = useState<StopRule>("or-mid");
  const [stopValue, setStopValue] = useState("1.5");
  const [targetR, setTargetR] = useState("2");
  const [limits, setLimits] = useState<Limits | null>(null);
  const [book, setBook] = useState<Position[] | null>(null);
  const [data, setData] = useState<{ instrument: Instrument; candles: Candle[]; entry: EntryState } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setLimits(loadLimits());
    loadBook().then(setBook).catch((reason) => setMessage(errorText(reason)));
  }, []);

  async function check() {
    setBusy(true); setMessage(""); setData(null);
    try {
      const instrument = await findStock(symbol.trim().toUpperCase().replace(/-EQ$/, ""));
      const candles = await fetchCandles(instrument, "FIVE_MINUTE", 60);
      setData({ instrument, candles, entry: checkEntry(candles) });
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  let plan: Plan | null = null, planError = "", replay: Replay | null = null, past: PastTrades | null = null, replayError = "";
  if (data?.entry.status === "triggered") {
    try {
      plan = planExit(data.entry.price!, data.entry, stopRule, Number(stopValue), Number(targetR));
    } catch (reason) { planError = errorText(reason); }
    if (plan) {
      try {
        const sessions = fullSessions(data.candles, data.entry.day);
        replay = simulate(sessions, plan, data.entry.bar!);
        past = pastTrades(sessions, stopRule, Number(stopValue), Number(targetR));
      } catch (reason) { replayError = errorText(reason); }
    }
  }
  const size = plan && limits && book ? sizeTrade(limits, plan, cashFree(limits, book)) : null;
  const blocks = plan && limits && book && size ? checkRisk(limits, { symbol: data!.instrument.symbol, quantity: size.quantity, plan }, book) : [];
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
  if (data && plan && data.entry.day !== today) blocks.unshift(`This signal is from ${data.entry.day}, not today.`);

  /** Fills at the live price and re-checks every limit with it. */
  async function place() {
    if (!plan || !limits || !data) return;
    setBusy(true); setMessage("");
    try {
      const token = data.instrument.symbol_token;
      const price = (await fetchQuotes([token])).get(token)?.ltp;
      if (!price) throw new Error("No live price, so no order was placed.");
      if (price <= plan.stop || price >= plan.target) throw new Error(`Price ${money.format(price)} is already outside the stop/target range.`);
      const risk = price - plan.stop;
      const live: Plan = { entry: price, stop: plan.stop, risk, targetR: plan.targetR, target: Math.round((price + plan.targetR * risk) * 20) / 20 };
      const fresh = await loadBook();
      const sized = sizeTrade(limits, live, cashFree(limits, fresh));
      const reasons = checkRisk(limits, { symbol: data.instrument.symbol, quantity: sized.quantity, plan: live }, fresh);
      if (reasons.length) throw new Error(reasons.join(" "));
      if (!window.confirm(`PAPER BUY ${sized.quantity} ${data.instrument.symbol} @ ${money.format(price)}\nStop ${money.format(live.stop)} · Target ${money.format(live.target)}\nLoss at stop ${money.format(sized.maxLoss)}`)) return;
      await openPosition({ symbol: data.instrument.symbol, symbolToken: token, quantity: sized.quantity, entry: price, stop: live.stop, target: live.target });
      setBook(await loadBook());
      setMessage("Paper position opened. While the site is open it closes by itself at stop, target or 15:15.");
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  const entry = data?.entry;
  return (
    <section className="module scanner-panel" aria-label="Trade plan">
      <div className="scanner-filters">
        <label>NSE stock<input value={symbol} onChange={(e) => setSymbol(e.target.value)} /></label>
        <label>Stop rule<select value={stopRule} onChange={(e) => setStopRule(e.target.value as StopRule)}>
          <option value="or-mid">Opening range middle</option><option value="or-low">Opening range low</option>
          <option value="atr">ATR multiple</option><option value="pct">Percent below</option></select></label>
        {(stopRule === "atr" || stopRule === "pct") && <label>{stopRule === "atr" ? "ATR x" : "Percent"}<input type="number" step="0.1" value={stopValue} onChange={(e) => setStopValue(e.target.value)} /></label>}
        <label>Target (R)<input type="number" step="0.5" min="0.5" value={targetR} onChange={(e) => setTargetR(e.target.value)} /></label>
        <button type="button" className="submit-btn" onClick={() => void check()} disabled={busy}>{busy ? "Please wait…" : "Check entry"}</button>
      </div>

      {entry && <div className="scanner-results">
        <h3>1. Entry · {entry.day}</h3>
        <p className="notice">{entry.status === "triggered" ? `Triggered at ${entry.time}, ${money.format(entry.price!)}: a candle closed above the range high ${money.format(entry.orHigh)}.`
          : entry.status === "waiting" ? `Wait. Last close ${money.format(entry.last)}; a 5-min close above ${money.format(entry.level)} is needed.`
          : entry.status === "expired" ? "No entry formed on this day." : entry.status === "forming" ? "The opening range completes at 09:30." : "Data for this day is incomplete."}</p>
      </div>}
      {planError && <p className="notice error">{planError}</p>}
      {plan && <div className="scanner-results">
        <h3>2. Exit plan</h3>
        <p className="notice">Entry {money.format(plan.entry)} · Stop {money.format(plan.stop)} · Target {money.format(plan.target)} ({plan.targetR}R) · out by 15:15</p>
        <h3>3. Time Machine</h3>
        {replay && past ? <p className="notice">{replay.replays.toLocaleString("en-IN")} replays: target first {pct(replay.target)}, stop first {pct(replay.stop)}, neither {pct(replay.neither)}. Average {replay.averageR.toFixed(2)}R.<br />
          In the last {past.sessions} days this rule triggered {past.triggered} times: target {past.target}, stop {past.stop}, time exit {past.close}, average {past.averageR.toFixed(2)}R.<br />
          <strong>{verdict(replay, plan.targetR)}</strong> Brokerage and tax are not included.</p> : <p className="notice">{replayError}</p>}
        <h3>4. Budget and risk</h3>
        {size && <p className="notice">Quantity {size.quantity} (limited by: {size.decidedBy}) · loss at stop {money.format(size.maxLoss)}</p>}
        {blocks.length ? <p className="notice error"><strong>BLOCK:</strong> {blocks.join(" ")}</p> : size && <p className="notice"><strong>PASS:</strong> within all limits.</p>}
        <h3>5. Paper order</h3>
        <button type="button" className="submit-btn" onClick={() => void place()} disabled={busy || !size || blocks.length > 0}>Place paper BUY</button>
      </div>}
      {message && <p className="notice" role="status">{message}</p>}

      {limits && <details className="quote-details"><summary>My limits (budget and risk)</summary>
        <div className="scanner-filters">
          {LIMIT_FIELDS.map(([key, label]) => <label key={key}>{label}<input type="number" min="0" value={limits[key]} onChange={(e) => { const next = { ...limits, [key]: Number(e.target.value) }; setLimits(next); saveLimits(next); }} /></label>)}
          <label>Blocked stocks<input value={limits.blocked} onChange={(e) => { const next = { ...limits, blocked: e.target.value }; setLimits(next); saveLimits(next); }} /></label>
        </div>
      </details>}
      <p className="symbol">BUY (long) only, NSE equity, paper money. Method: day-trader-skill (MIT).</p>
    </section>
  );
}
