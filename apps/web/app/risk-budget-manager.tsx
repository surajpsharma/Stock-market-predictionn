"use client";

import { useMemo, useState } from "react";
import { buildPaperTradePlan, type StrategySetup } from "./strategy-engine";

type StrategyRow = { symbol: string; setups: StrategySetup[] };

type Props = { rows: StrategyRow[] };

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

function numeric(value: string): number {
  return value.trim() === "" ? Number.NaN : Number(value);
}

/** User-configured, paper-only position sizing and daily risk gate. */
export default function RiskBudgetManager({ rows }: Props) {
  const [capital, setCapital] = useState("");
  const [riskPercent, setRiskPercent] = useState("1");
  const [dailyLimitPercent, setDailyLimitPercent] = useState("3");
  const [dailyLossUsed, setDailyLossUsed] = useState("0");
  const [allocationPercent, setAllocationPercent] = useState("20");
  const [maxPositions, setMaxPositions] = useState("3");
  const [openPositions, setOpenPositions] = useState("0");

  const settings = useMemo(() => {
    const values = {
      capital: numeric(capital),
      riskPercent: numeric(riskPercent),
      dailyLimitPercent: numeric(dailyLimitPercent),
      dailyLossUsed: numeric(dailyLossUsed),
      allocationPercent: numeric(allocationPercent),
      maxPositions: numeric(maxPositions),
      openPositions: numeric(openPositions),
    };
    const valid = Number.isFinite(values.capital) && values.capital > 0 &&
      Number.isFinite(values.riskPercent) && values.riskPercent > 0 && values.riskPercent <= 5 &&
      Number.isFinite(values.dailyLimitPercent) && values.dailyLimitPercent > 0 && values.dailyLimitPercent <= 10 &&
      Number.isFinite(values.dailyLossUsed) && values.dailyLossUsed >= 0 &&
      Number.isFinite(values.allocationPercent) && values.allocationPercent > 0 && values.allocationPercent <= 100 &&
      Number.isInteger(values.maxPositions) && values.maxPositions >= 1 && values.maxPositions <= 20 &&
      Number.isInteger(values.openPositions) && values.openPositions >= 0;
    const dailyLimitAmount = values.capital * values.dailyLimitPercent / 100;
    return { ...values, valid, dailyLimitAmount, remainingDailyRisk: dailyLimitAmount - values.dailyLossUsed };
  }, [capital, riskPercent, dailyLimitPercent, dailyLossUsed, allocationPercent, maxPositions, openPositions]);

  const candidates = rows.flatMap((row) => row.setups.map((setup) => ({
    symbol: row.symbol,
    setup,
    plan: buildPaperTradePlan(setup),
  })));

  let reservedRisk = 0;
  let reservedPositions = 0;

  return (
    <section className="scanner-results" aria-label="Risk and budget manager">
      <h3>Risk Manager + Budget Manager · Paper only</h3>
      <p className="notice">Enter your own simulation settings. Nothing is saved or sent to Angel One. Watch setups are always blocked. Multiple displayed setups reserve the daily risk budget sequentially in table order.</p>
      <div className="scanner-filters">
        <label>Virtual capital (₹)<input type="number" min="1" step="100" value={capital} onChange={(event) => setCapital(event.target.value)} placeholder="Enter capital" /></label>
        <label>Risk per trade (%)<input type="number" min="0.1" max="5" step="0.1" value={riskPercent} onChange={(event) => setRiskPercent(event.target.value)} /></label>
        <label>Max daily loss (%)<input type="number" min="0.1" max="10" step="0.1" value={dailyLimitPercent} onChange={(event) => setDailyLimitPercent(event.target.value)} /></label>
        <label>Daily loss used (₹)<input type="number" min="0" step="1" value={dailyLossUsed} onChange={(event) => setDailyLossUsed(event.target.value)} /></label>
        <label>Max capital allocation (%)<input type="number" min="1" max="100" step="1" value={allocationPercent} onChange={(event) => setAllocationPercent(event.target.value)} /></label>
        <label>Max open positions<input type="number" min="1" max="20" step="1" value={maxPositions} onChange={(event) => setMaxPositions(event.target.value)} /></label>
        <label>Currently open positions<input type="number" min="0" step="1" value={openPositions} onChange={(event) => setOpenPositions(event.target.value)} /></label>
      </div>
      {!settings.valid ? (
        <p className="notice error" role="alert">Enter valid settings: capital above zero, risk 0–5%, daily limit 0–10%, allocation 0–100%, and valid position counts.</p>
      ) : (
        <div className="notice" role="status">
          Daily loss limit: <strong>{money.format(settings.dailyLimitAmount)}</strong> · Remaining daily risk: <strong>{money.format(Math.max(0, settings.remainingDailyRisk))}</strong>
          {settings.remainingDailyRisk <= 0 && <span className="negative"> · Daily loss limit reached — new paper entries blocked.</span>}
        </div>
      )}
      {candidates.length > 0 ? (
        <div className="market-table-wrap">
          <table className="market-table">
            <thead><tr><th>Stock</th><th>Setup</th><th>Risk gate</th><th>Risk budget</th><th>Quantity</th><th>Capital used</th><th>Max loss</th><th>Reason</th></tr></thead>
            <tbody>{candidates.map(({ symbol, setup, plan }, index) => {
              const remainingRisk = settings.remainingDailyRisk - reservedRisk;
              const availableSlots = settings.maxPositions - settings.openPositions - reservedPositions;
              const riskBudget = settings.valid ? Math.min(
                settings.capital * settings.riskPercent / 100,
                Math.max(0, remainingRisk),
              ) : 0;
              const allocationCap = settings.valid ? settings.capital * settings.allocationPercent / 100 : 0;
              const riskQuantity = plan.status === "valid" && plan.riskPerShare > 0 ? Math.floor(riskBudget / plan.riskPerShare) : 0;
              const capitalQuantity = plan.status === "valid" && plan.entryPrice > 0 ? Math.floor(allocationCap / plan.entryPrice) : 0;
              const quantity = settings.valid ? Math.max(0, Math.min(riskQuantity, capitalQuantity)) : 0;
              const blockedReason = !settings.valid ? "Complete valid risk settings."
                : setup.status !== "confirmed" ? "Watch only — confirmation required."
                : plan.status !== "valid" ? plan.reason
                : availableSlots <= 0 ? "Maximum open positions reached."
                : remainingRisk <= 0 ? "Daily loss limit reached."
                : quantity < 1 ? "Capital/risk budget is too small for one share."
                : "PASS — paper sizing only.";
              const pass = blockedReason.startsWith("PASS");
              if (pass) {
                reservedRisk += quantity * plan.riskPerShare;
                reservedPositions += 1;
              }
              return <tr key={symbol + setup.strategy + index}>
                <td><strong>{symbol}</strong></td>
                <td>{setup.strategy.replaceAll("_", " ")}</td>
                <td><span className={"scanner-freshness " + (pass ? "fresh" : "closed")}>{pass ? "PASS" : "BLOCK"}</span></td>
                <td>{settings.valid ? money.format(riskBudget) : "—"}</td>
                <td>{pass ? quantity.toLocaleString("en-IN") : "0"}</td>
                <td>{pass ? money.format(quantity * plan.entryPrice) : "—"}</td>
                <td>{pass ? money.format(quantity * plan.riskPerShare) : "—"}</td>
                <td>{blockedReason}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      ) : <p className="notice">Run a strategy scan to calculate risk and paper position size.</p>}
      <p className="symbol">Sizing assumes one-share units and the displayed stop price; slippage, taxes, liquidity, gaps and lot-size rules are not included. Derivatives are not sized by this equity calculator.</p>
    </section>
  );
}
