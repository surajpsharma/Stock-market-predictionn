"use client";

export type StrategyCandle = {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type StrategySetup = {
  strategy: "opening_range_breakout" | "bull_flag" | "oversold_reversal";
  status: "confirmed" | "watch";
  triggerPrice: number;
  invalidationPrice: number;
  observedAt: string;
  rationale: string;
};

function validate(candles: StrategyCandle[]): StrategyCandle[] {
  const rows = [...candles];
  for (const candle of rows) {
    const prices = [candle.open, candle.high, candle.low, candle.close];
    if (!Number.isFinite(Date.parse(candle.timestamp)) ||
        prices.some((price) => !Number.isFinite(price) || price <= 0) ||
        candle.high < Math.max(...prices) || candle.low > Math.min(...prices) ||
        !Number.isInteger(candle.volume) || candle.volume < 0) {
      throw new Error("Angel One returned invalid OHLCV candle data.");
    }
  }
  if (rows.some((row, index) => index > 0 && Date.parse(rows[index - 1].timestamp) >= Date.parse(row.timestamp))) {
    throw new Error("Candle timestamps are duplicated or out of order.");
  }
  return rows;
}

function orb(candles: StrategyCandle[]): StrategySetup | null {
  if (candles.length < 4) return null;
  const openingHigh = Math.max(...candles.slice(0, 3).map((candle) => candle.high));
  const openingLow = Math.min(...candles.slice(0, 3).map((candle) => candle.low));
  const latest = candles[candles.length - 1];
  if (latest.close <= openingHigh) return null;
  return {
    strategy: "opening_range_breakout",
    status: "confirmed",
    triggerPrice: latest.close,
    invalidationPrice: openingLow,
    observedAt: latest.timestamp,
    rationale: "Latest completed 5-minute candle closed above the first 15-minute range; wick-only breaks are ignored.",
  };
}

function bullFlag(candles: StrategyCandle[]): StrategySetup | null {
  const poleBars = 5;
  if (candles.length < poleBars + 3 + 1) return null;
  for (let flagSize = 3; flagSize <= Math.min(8, candles.length - poleBars - 1); flagSize += 1) {
    const poleEnd = candles.length - flagSize - 1;
    const pole = candles.slice(poleEnd - poleBars, poleEnd);
    const flag = candles.slice(poleEnd, candles.length - 1);
    const breakout = candles[candles.length - 1];
    if (pole.length !== poleBars || flag.length !== flagSize) continue;
    const poleGain = pole[pole.length - 1].close / pole[0].open - 1;
    const poleHigh = Math.max(...pole.map((candle) => candle.high));
    const poleLow = Math.min(...pole.map((candle) => candle.low));
    const flagHigh = Math.max(...flag.map((candle) => candle.high));
    const flagLow = Math.min(...flag.map((candle) => candle.low));
    const pullback = (poleHigh - flagLow) / Math.max(poleHigh - poleLow, 1e-9);
    if (poleGain >= 0.04 && pullback >= 0 && pullback <= 0.5 && breakout.close > flagHigh) {
      return {
        strategy: "bull_flag",
        status: "confirmed",
        triggerPrice: breakout.close,
        invalidationPrice: flagLow,
        observedAt: breakout.timestamp,
        rationale: "Strong prior advance, shallow consolidation, then a completed close above the flag high.",
      };
    }
  }
  return null;
}

function rsi(closes: number[], period = 14): number | null {
  if (closes.length <= period) return null;
  const changes = closes.slice(1).map((close, index) => close - closes[index]);
  let averageGain = changes.slice(0, period).reduce((sum, change) => sum + Math.max(change, 0), 0) / period;
  let averageLoss = changes.slice(0, period).reduce((sum, change) => sum + Math.max(-change, 0), 0) / period;
  for (const change of changes.slice(period)) {
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (averageLoss === 0) return averageGain === 0 ? 50 : 100;
  const strength = averageGain / averageLoss;
  return 100 - 100 / (1 + strength);
}

function oversold(candles: StrategyCandle[]): StrategySetup | null {
  if (candles.length < 16) return null;
  const closes = candles.map((candle) => candle.close);
  const previous = rsi(closes.slice(0, -1));
  const current = rsi(closes);
  if (previous === null || current === null || !(previous < 30 && current >= 30)) return null;
  const latest = candles[candles.length - 1];
  return {
    strategy: "oversold_reversal",
    status: "watch",
    triggerPrice: latest.close,
    invalidationPrice: latest.low,
    observedAt: latest.timestamp,
    rationale: "RSI(14) crossed back above 30; this is a watch setup and still needs confirmation.",
  };
}

export function detectIndianSetups(
  input: StrategyCandle[],
  indiaDate: string,
): StrategySetup[] {
  const candles = validate(input);
  const today = candles.filter((candle) => {
    const localDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date(candle.timestamp));
    return localDate === indiaDate;
  });
  const setups = [
    orb(today),
    bullFlag(candles),
    oversold(candles),
  ];
  return setups.filter((setup): setup is StrategySetup => setup !== null);
}


export type PaperTradePlan = {
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  riskPerShare: number;
  rewardPerShare: number;
  riskReward: number;
  status: "valid" | "invalid";
  reason: string;
};

/** Long-only paper plan; this function never submits broker orders. */
export function buildPaperTradePlan(setup: StrategySetup, riskReward = 2): PaperTradePlan {
  const entryPrice = setup.triggerPrice;
  const stopLoss = setup.invalidationPrice;
  const riskPerShare = entryPrice - stopLoss;
  if (!Number.isFinite(entryPrice) || !Number.isFinite(stopLoss) ||
      entryPrice <= 0 || stopLoss <= 0 || riskPerShare <= 0 ||
      !Number.isFinite(riskReward) || riskReward < 1 || riskReward > 5) {
    return {
      entryPrice, stopLoss, targetPrice: 0, riskPerShare: 0,
      rewardPerShare: 0, riskReward, status: "invalid",
      reason: "Invalid long plan: stop-loss must be below the completed-candle entry reference.",
    };
  }
  const rewardPerShare = riskPerShare * riskReward;
  return {
    entryPrice, stopLoss, targetPrice: entryPrice + rewardPerShare,
    riskPerShare, rewardPerShare, riskReward, status: "valid",
    reason: setup.status === "watch"
      ? "Watch setup only; wait for separate confirmation. No entry is authorized."
      : "Paper plan only. Entry reference is the completed candle close; actual fill may differ.",
  };
}
