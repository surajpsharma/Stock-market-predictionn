/**
 * Deterministic, rule-based signal engine. Every value at bar i uses bars 0..i only.
 * Approach (scan, fixed stop/target before entry, stop-first history replay) follows
 * github.com/Jakeschincariol/day-trader-skill (MIT), rewritten for NSE data.
 */
export type Candle = { timestamp: string; open: number; high: number; low: number; close: number; volume: number };
export type Mode = "intraday" | "delivery";
export type Side = "BUY" | "SELL";

export const RULES = { stopAtr: 1.5, rewardR: 2, costPercent: 0.1, minSamples: 20, maxHoldDays: 20, warmup: 55 };

type Bar = { day: string; minute: number };
export type Series = {
  bars: Bar[]; ema20: number[]; ema50: number[]; rsi: number[]; atr: number[];
  vwap: (number | null)[]; volumeRatio: (number | null)[]; rangeHigh: (number | null)[]; rangeLow: (number | null)[];
};

const ist = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function istBar(timestamp: string): Bar {
  const parts = ist.formatToParts(new Date(timestamp));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  values.forEach((v, i) => out.push(i === 0 ? v : v * k + out[i - 1] * (1 - k)));
  return out;
}

export function buildSeries(candles: Candle[]): Series {
  const bars = candles.map((c) => istBar(c.timestamp));
  const closes = candles.map((c) => c.close);
  const rsi: number[] = [], atr: number[] = [];
  const vwap: (number | null)[] = [], volumeRatio: (number | null)[] = [];
  const rangeHigh: (number | null)[] = [], rangeLow: (number | null)[] = [];
  let gain = 0, loss = 0, range = 0, pv = 0, vol = 0, orHigh = -Infinity, orLow = Infinity;

  candles.forEach((c, i) => {
    const previous = i ? closes[i - 1] : c.open;
    const change = c.close - previous;
    const n = Math.min(i + 1, 14);
    gain = (gain * (n - 1) + Math.max(change, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-change, 0)) / n;
    rsi.push(loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
    const tr = Math.max(c.high - c.low, Math.abs(c.high - previous), Math.abs(c.low - previous));
    range = (range * (n - 1) + tr) / n;
    atr.push(range);

    if (i === 0 || bars[i].day !== bars[i - 1].day) { pv = 0; vol = 0; orHigh = -Infinity; orLow = Infinity; }
    pv += ((c.high + c.low + c.close) / 3) * c.volume;
    vol += c.volume;
    vwap.push(vol > 0 ? pv / vol : null);
    // Opening range = bars starting 09:15, 09:20, 09:25.
    if (bars[i].minute < 570) { orHigh = Math.max(orHigh, c.high); orLow = Math.min(orLow, c.low); }
    const ready = bars[i].minute >= 570 && Number.isFinite(orHigh);
    rangeHigh.push(ready ? orHigh : null);
    rangeLow.push(ready ? orLow : null);

    const past = candles.slice(Math.max(0, i - 20), i);
    const average = past.length === 20 ? past.reduce((s, p) => s + p.volume, 0) / 20 : 0;
    volumeRatio.push(average > 0 ? c.volume / average : null);
  });

  return { bars, ema20: ema(closes, 20), ema50: ema(closes, 50), rsi, atr, vwap, volumeRatio, rangeHigh, rangeLow };
}

export type Signal = { side: Side; trigger: string; reasons: string[]; score: number };

/** Returns a signal only when there is a fresh trigger AND the trend and filters agree. */
export function signalAt(candles: Candle[], s: Series, i: number, mode: Mode): Signal | null {
  if (i < RULES.warmup) return null;
  const c = candles[i], prev = candles[i - 1];
  // Intraday: new entries only between 09:30 and 14:45.
  if (mode === "intraday" && (s.bars[i].minute < 570 || s.bars[i].minute > 885)) return null;

  const lookback = candles.slice(i - 20, i);
  const high20 = Math.max(...lookback.map((p) => p.high));
  const low20 = Math.min(...lookback.map((p) => p.low));

  for (const side of (mode === "intraday" ? ["BUY", "SELL"] : ["BUY"]) as Side[]) {
    const up = side === "BUY";
    const beyond = (value: number, level: number) => (up ? value > level : value < level);
    if (!(beyond(s.ema20[i], s.ema50[i]) && beyond(c.close, s.ema20[i]))) continue;

    let trigger = "";
    const orLevel = up ? s.rangeHigh[i] : s.rangeLow[i];
    if (mode === "intraday" && orLevel !== null && beyond(c.close, orLevel) && !beyond(prev.close, orLevel)) {
      trigger = up ? "Opening range breakout" : "Opening range breakdown";
    } else if (beyond(c.close, up ? high20 : low20)) {
      trigger = up ? "20-candle high breakout" : "20-candle low breakdown";
    } else if (!beyond(prev.close, s.ema20[i - 1]) && beyond(c.close, prev.close)) {
      trigger = up ? "Bounce from EMA20 pullback" : "Rejection at EMA20 pullback";
    }
    if (!trigger) continue;

    const reasons = [trigger, up ? "Uptrend (EMA20 > EMA50)" : "Downtrend (EMA20 < EMA50)"];
    let score = 0, checks = 0;
    const check = (ok: boolean, text: string) => { checks += 1; if (ok) { score += 1; reasons.push(text); } };
    const rsi = s.rsi[i];
    check(up ? rsi >= 50 && rsi <= 72 : rsi <= 50 && rsi >= 28, `RSI ${rsi.toFixed(0)} supports momentum`);
    const ratio = s.volumeRatio[i];
    if (ratio !== null) check(ratio >= 1.3, `Volume ${ratio.toFixed(1)}x average`);
    const vwap = s.vwap[i];
    if (mode === "intraday" && vwap !== null) check(beyond(c.close, vwap), up ? "Price above VWAP" : "Price below VWAP");
    // At most one filter may fail.
    if (score >= Math.max(1, checks - 1)) return { side, trigger, reasons, score: checks ? score / checks : 0 };
  }
  return null;
}

export type Levels = { entry: number; stop: number; target: number; risk: number };

export function levels(side: Side, entry: number, atr: number): Levels {
  const risk = Math.max(atr * RULES.stopAtr, entry * 0.002);
  const sign = side === "BUY" ? 1 : -1;
  return { entry, stop: entry - sign * risk, target: entry + sign * risk * RULES.rewardR, risk };
}

export type History = { samples: number; targetHits: number; stopHits: number; timeExits: number; winRate: number; averageR: number };

/** Replays the same rule on past bars: enter next open, stop checked before target, costs deducted. */
export function replayHistory(candles: Candle[], s: Series, mode: Mode, side: Side): History {
  let samples = 0, targetHits = 0, stopHits = 0, timeExits = 0, wins = 0, totalR = 0;
  let i = RULES.warmup;
  while (i < candles.length - 1) {
    const signal = signalAt(candles, s, i, mode);
    const start = i + 1;
    if (!signal || signal.side !== side || (mode === "intraday" && s.bars[start].day !== s.bars[i].day)) { i += 1; continue; }
    const plan = levels(side, candles[start].open, s.atr[i]);
    const sign = side === "BUY" ? 1 : -1;
    let exit: number | null = null, j = start;
    for (; j < candles.length; j += 1) {
      const c = candles[j];
      const stopTouched = side === "BUY" ? c.low <= plan.stop : c.high >= plan.stop;
      const targetTouched = side === "BUY" ? c.high >= plan.target : c.low <= plan.target;
      // A gap beyond the stop fills at the worse open.
      if (stopTouched) { exit = side === "BUY" ? Math.min(c.open, plan.stop) : Math.max(c.open, plan.stop); stopHits += 1; break; }
      if (targetTouched) { exit = plan.target; targetHits += 1; break; }
      const squareOff = mode === "intraday"
        ? s.bars[j].minute >= 910 || j + 1 >= candles.length || s.bars[j + 1].day !== s.bars[j].day
        : j - start + 1 >= RULES.maxHoldDays;
      if (squareOff) { exit = c.close; timeExits += 1; break; }
    }
    if (exit === null) break; // still open at the end of the data: not counted
    const r = (sign * (exit - plan.entry) - (plan.entry * RULES.costPercent) / 100) / plan.risk;
    samples += 1; totalR += r; if (r > 0) wins += 1;
    i = j + 1;
  }
  return { samples, targetHits, stopHits, timeExits, winRate: samples ? (wins / samples) * 100 : 0, averageR: samples ? totalR / samples : 0 };
}

export type Verdict = "BUY" | "SELL" | "WAIT";
export type Analysis = {
  verdict: Verdict; signalSide: Side | null; reasons: string[]; levels: Levels | null;
  history: History | null; lastClose: number; lastTime: string;
  /** Breakout levels to watch in either direction, and whether the intraday entry window has closed. */
  watch: { above: number; below: number }; entryClosed: boolean;
  /** For a WAIT with no signal: the trend-side level to wait for. Not a signal. */
  pending: (Levels & { side: Side }) | null;
};

export function analyze(candles: Candle[], mode: Mode): Analysis {
  if (candles.length <= RULES.warmup) throw new Error("Analysis needs at least 56 candles.");
  candles.forEach((c, i) => {
    const bad = [c.open, c.high, c.low, c.close].some((p) => !Number.isFinite(p) || p <= 0) || c.high < c.low ||
      (i > 0 && Date.parse(candles[i - 1].timestamp) >= Date.parse(c.timestamp));
    if (bad) throw new Error("Candle data is invalid.");
  });
  const s = buildSeries(candles);
  const i = candles.length - 1;
  const signal = signalAt(candles, s, i, mode);
  const recent = candles.slice(-20);
  const base = {
    lastClose: candles[i].close, lastTime: candles[i].timestamp,
    watch: { above: Math.max(...recent.map((c) => c.high)), below: Math.min(...recent.map((c) => c.low)) },
    entryClosed: mode === "intraday" && s.bars[i].minute > 885,
    pending: null as Analysis["pending"],
  };
  if (!signal) {
    const trend = s.ema20[i] > s.ema50[i] ? "up" : "down";
    const side: Side | null = base.entryClosed ? null : trend === "up" ? "BUY" : mode === "intraday" ? "SELL" : null;
    const pending = side ? { side, ...levels(side, side === "BUY" ? base.watch.above : base.watch.below, s.atr[i]) } : null;
    return { ...base, pending, verdict: "WAIT", signalSide: null, levels: null, history: null,
      reasons: [base.entryClosed
        ? "No new intraday entry after 2:45 PM. Analyze again after 9:30 on the next trading day."
        : `No new entry trigger right now. Trend ${trend}, RSI ${s.rsi[i].toFixed(0)}.`] };
  }
  const history = replayHistory(candles, s, mode, signal.side);
  const reasons = [...signal.reasons];
  let verdict: Verdict = signal.side;
  if (history.samples >= RULES.minSamples && history.averageR <= 0) {
    verdict = "WAIT";
    reasons.push("There is a signal, but this rule has lost on this stock before, so WAIT.");
  }
  return { ...base, verdict, signalSide: signal.side, reasons, levels: levels(signal.side, candles[i].close, s.atr[i]), history };
}

export function quantityFor(capital: number, riskPercent: number, plan: Levels, lot = 1): number {
  if (!(capital > 0) || !(riskPercent > 0) || !(plan.risk > 0)) return 0;
  const units = Math.min(Math.floor((capital * riskPercent) / 100 / plan.risk), Math.floor(capital / plan.entry));
  return Math.floor(units / lot) * lot;
}

export type LiveTrade = {
  side: Side; trigger: string; entryIndex: number; plan: Levels;
  exitIndex?: number; exitPrice?: number; exitReason?: "stop" | "target" | "time";
};

/**
 * Today's intraday trades on the chart. Signals come from closed candles only; the entry is the next
 * candle's open. `forming` is the candle still being built: it can hit a stop or target, never signal.
 */
export function dayTrades(closed: Candle[], forming?: Candle): LiveTrade[] {
  const candles = forming ? [...closed, forming] : closed;
  if (closed.length <= RULES.warmup) return [];
  const s = buildSeries(candles);
  const day = s.bars[candles.length - 1].day;
  const trades: LiveTrade[] = [];
  let i = RULES.warmup;
  while (i < closed.length) {
    const signal = s.bars[i].day === day ? signalAt(candles, s, i, "intraday") : null;
    if (!signal) { i += 1; continue; }
    const start = i + 1;
    if (start >= candles.length || s.bars[start].day !== day) break;
    const trade: LiveTrade = { side: signal.side, trigger: signal.trigger, entryIndex: start, plan: levels(signal.side, candles[start].open, s.atr[i]) };
    const up = signal.side === "BUY";
    let j = start;
    for (; j < candles.length; j += 1) {
      const c = candles[j];
      if (up ? c.low <= trade.plan.stop : c.high >= trade.plan.stop) {
        trade.exitPrice = up ? Math.min(c.open, trade.plan.stop) : Math.max(c.open, trade.plan.stop); trade.exitReason = "stop";
      } else if (up ? c.high >= trade.plan.target : c.low <= trade.plan.target) {
        trade.exitPrice = trade.plan.target; trade.exitReason = "target";
      } else if (j < closed.length && s.bars[j].minute >= 910) {
        trade.exitPrice = c.close; trade.exitReason = "time";
      }
      if (trade.exitReason) { trade.exitIndex = j; break; }
    }
    trades.push(trade);
    if (!trade.exitReason) break;
    i = j + 1;
  }
  return trades;
}
