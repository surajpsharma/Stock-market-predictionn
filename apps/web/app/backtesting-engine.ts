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
