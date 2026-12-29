"use client";

import { detectIndianSetups, type StrategyCandle, type StrategySetup } from "./strategy-engine";

export type BacktestStrategy = StrategySetup["strategy"] | "all";
export type BacktestTrade = {
  strategy: StrategySetup["strategy"];
  signalAt: string;
  entryAt: string;
  exitAt: string;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  targetPrice: number;
  quantity: number;
  grossPnl: number;
  estimatedCosts: number;
  netPnl: number;
  rMultiple: number;
  exitReason: "stop_loss" | "target" | "end_of_day" | "end_of_data";
};

export type BacktestReport = {
  trades: BacktestTrade[];
  startingCapital: number;
  endingEquity: number;
  totalNetPnl: number;
  returnPercent: number;
  winRate: number;
  profitFactor: number | null;
  maxDrawdown: number;
  averageR: number;
  candleCount: number;
};

function indiaDate(timestamp: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(timestamp));
}

function validateCandles(candles: StrategyCandle[]): void {
  if (candles.length < 4) throw new Error("Not enough historical candles to run a backtest.");
  let previous = Number.NEGATIVE_INFINITY;
  for (const candle of candles) {
    const timestamp = Date.parse(candle.timestamp);
    const prices = [candle.open, candle.high, candle.low, candle.close];
    if (!Number.isFinite(timestamp) || timestamp <= previous ||
        prices.some((price) => !Number.isFinite(price) || price <= 0) ||
        candle.high < Math.max(...prices) || candle.low > Math.min(...prices) ||
        !Number.isInteger(candle.volume) || candle.volume < 0) {
      throw new Error("Historical candles failed timestamp or OHLCV quality checks.");
    }
    previous = timestamp;
  }
}

/**
 * Deterministic long-only historical replay.
 * Signals are calculated only from candles available at that point in time;
 * entry is the next candle open. If stop and target are both touched in one
 * candle, the stop is assumed first (conservative fill ordering).
 */
export function runHistoricalBacktest(
  candles: StrategyCandle[],
  options: {
    strategy: BacktestStrategy;
    startingCapital: number;
    riskPercent: number;
    maxAllocationPercent: number;
    riskReward: number;
    costBps: number;
  },
): BacktestReport {
  validateCandles(candles);
  const { strategy, startingCapital, riskPercent, maxAllocationPercent, riskReward, costBps } = options;
  if (!Number.isFinite(startingCapital) || startingCapital <= 0 ||
      !Number.isFinite(riskPercent) || riskPercent <= 0 || riskPercent > 5 ||
      !Number.isFinite(maxAllocationPercent) || maxAllocationPercent <= 0 || maxAllocationPercent > 100 ||
      !Number.isFinite(riskReward) || riskReward < 1 || riskReward > 5 ||
      !Number.isFinite(costBps) || costBps < 0 || costBps > 200) {
    throw new Error("Backtest settings are outside the permitted ranges.");
  }

  let equity = startingCapital;
  let peak = startingCapital;
  let maxDrawdown = 0;
  let cursor = 3;
  const trades: BacktestTrade[] = [];

  while (cursor < candles.length - 1 && equity > 0) {
    const signalCandle = candles[cursor];
    const setups = detectIndianSetups(candles.slice(0, cursor + 1), indiaDate(signalCandle.timestamp));
    const setup = setups.find((candidate) =>
      candidate.status === "confirmed" && (strategy === "all" || candidate.strategy === strategy)
    );
    if (!setup) {
      cursor += 1;
      continue;
    }

    const entryCandle = candles[cursor + 1];
    // Intraday signals must not be carried into the next trading session.
    if (indiaDate(entryCandle.timestamp) !== indiaDate(signalCandle.timestamp)) {
      cursor += 1;
      continue;
    }
    const entryPrice = entryCandle.open;
    const riskPerShare = entryPrice - setup.invalidationPrice;
    if (!Number.isFinite(riskPerShare) || riskPerShare <= 0) {
      cursor += 1;
      continue;
    }
    const targetPrice = entryPrice + riskPerShare * riskReward;
    const riskBudget = equity * (riskPercent / 100);
    const allocationBudget = equity * (maxAllocationPercent / 100);
    const quantity = Math.min(
      Math.floor(riskBudget / riskPerShare),
      Math.floor(allocationBudget / entryPrice),
    );
    if (quantity < 1) {
      cursor += 1;
      continue;
    }

    let exitIndex = candles.length - 1;
    let exitPrice = candles[exitIndex].close;
    let exitReason: BacktestTrade["exitReason"] = "end_of_data";
    const entryDate = indiaDate(entryCandle.timestamp);
    for (let index = cursor + 1; index < candles.length; index += 1) {
      const candle = candles[index];
      if (indiaDate(candle.timestamp) !== entryDate) {
        exitIndex = index - 1;
        exitPrice = candles[exitIndex].close;
        exitReason = "end_of_day";
        break;
      }
      const stopTouched = candle.low <= setup.invalidationPrice;
      const targetTouched = candle.high >= targetPrice;
      if (stopTouched) {
        exitIndex = index;
        // A gap through the stop is filled at the worse opening price.
        exitPrice = Math.min(candle.open, setup.invalidationPrice);
        exitReason = "stop_loss";
        break;
      }
      if (targetTouched) {
        exitIndex = index;
        exitPrice = targetPrice;
        exitReason = "target";
        break;
      }
    }

    const grossPnl = (exitPrice - entryPrice) * quantity;
    const estimatedCosts = (entryPrice + exitPrice) * quantity * costBps / 10_000;
    const netPnl = grossPnl - estimatedCosts;
    const riskAmount = riskPerShare * quantity;
    trades.push({
      strategy: setup.strategy, signalAt: setup.observedAt, entryAt: entryCandle.timestamp,
      exitAt: candles[exitIndex].timestamp, entryPrice, exitPrice,
      stopLoss: setup.invalidationPrice, targetPrice, quantity, grossPnl,
      estimatedCosts, netPnl, rMultiple: riskAmount > 0 ? netPnl / riskAmount : 0,
      exitReason,
    });
    equity += netPnl;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak > 0 ? (peak - equity) / peak * 100 : 0);
    cursor = exitIndex + 1;
  }

  const wins = trades.filter((trade) => trade.netPnl > 0);
  const losses = trades.filter((trade) => trade.netPnl < 0);
  const grossWins = wins.reduce((sum, trade) => sum + trade.netPnl, 0);
  const grossLosses = Math.abs(losses.reduce((sum, trade) => sum + trade.netPnl, 0));
  return {
    trades, startingCapital, endingEquity: equity, totalNetPnl: equity - startingCapital,
    returnPercent: (equity - startingCapital) / startingCapital * 100,
    winRate: trades.length ? wins.length / trades.length * 100 : 0,
    profitFactor: grossLosses > 0 ? grossWins / grossLosses : (grossWins > 0 ? null : 0),
    maxDrawdown, averageR: trades.length ? trades.reduce((sum, trade) => sum + trade.rMultiple, 0) / trades.length : 0,
    candleCount: candles.length,
  };
}

export type MonteCarloReport = {
  simulations: number;
  riskPercent: number;
  tradesPerPath: number;
  medianEndingEquity: number;
  fifthPercentileEquity: number;
  ninetyFifthPercentileEquity: number;
  probabilityOfLoss: number;
  medianMaxDrawdown: number;
  ninetyFifthPercentileDrawdown: number;
};

/** Bootstrap historical trade R-multiples with a seeded PRNG for reproducible paths. */
export function runMonteCarlo(
  report: BacktestReport,
  riskPercent: number,
  simulations = 10_000,
): MonteCarloReport {
  if (!report.trades.length) throw new Error("Monte Carlo needs at least one historical trade.");
  if (!Number.isFinite(report.startingCapital) || report.startingCapital <= 0 ||
      report.trades.some((trade) => !Number.isFinite(trade.rMultiple) || typeof trade.entryAt !== "string")) {
    throw new Error("Monte Carlo received invalid historical trade outcomes.");
  }
  if (!Number.isFinite(riskPercent) || riskPercent <= 0 || riskPercent > 5 ||
      !Number.isInteger(simulations) || simulations < 100 || simulations > 50_000) {
    throw new Error("Monte Carlo settings are outside the permitted ranges.");
  }

  const seedText = report.startingCapital + "|" + riskPercent + "|" +
    report.trades.map((trade) => trade.entryAt + ":" + trade.rMultiple.toFixed(6)).join("|");
  let seed = 2166136261;
  for (let index = 0; index < seedText.length; index += 1) {
    seed ^= seedText.charCodeAt(index);
    seed = Math.imul(seed, 16777619);
  }
  let state = seed >>> 0 || 1;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4_294_967_296;
  };
  const endings: number[] = [];
  const drawdowns: number[] = [];
  const riskFraction = riskPercent / 100;

  for (let run = 0; run < simulations; run += 1) {
    let equity = report.startingCapital;
    let peak = equity;
    let maxDrawdown = 0;
    for (let step = 0; step < report.trades.length; step += 1) {
      const sampled = report.trades[Math.floor(random() * report.trades.length)];
      equity = Math.max(0, equity * (1 + sampled.rMultiple * riskFraction));
      peak = Math.max(peak, equity);
      maxDrawdown = Math.max(maxDrawdown, peak > 0 ? (peak - equity) / peak * 100 : 0);
      if (equity === 0) break;
    }
    endings.push(equity);
    drawdowns.push(maxDrawdown);
  }

  const percentile = (values: number[], p: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * p;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    const fraction = position - lower;
    return sorted[lower] * (1 - fraction) + sorted[upper] * fraction;
  };
  return {
    simulations, riskPercent, tradesPerPath: report.trades.length,
    medianEndingEquity: percentile(endings, 0.5),
    fifthPercentileEquity: percentile(endings, 0.05),
    ninetyFifthPercentileEquity: percentile(endings, 0.95),
    probabilityOfLoss: endings.filter((value) => value < report.startingCapital).length / simulations * 100,
    medianMaxDrawdown: percentile(drawdowns, 0.5),
    ninetyFifthPercentileDrawdown: percentile(drawdowns, 0.95),
  };
}
