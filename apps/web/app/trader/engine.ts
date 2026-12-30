/**
 * The trading tools of github.com/Jakeschincariol/day-trader-skill (MIT), ported to
 * TypeScript for NSE (09:15-15:30 IST). Long side only, like the original. Paper only.
 */
import { buildSeries, istBar, type Candle } from "../analysis-engine.ts";
import { NSE_EQUITY_HOLIDAYS } from "./holidays.ts";

export type { Candle };
export const OPEN_MINUTE = 555;       // 09:15
export const FIRST_ENTRY = 570;       // 09:30, opening range complete
export const LAST_ENTRY = 900;        // 15:00
export const FLAT_BY = 915;           // 15:15
export const CLOSE_MINUTE = 930;      // 15:30
export const SESSION_BARS = 75;       // 5-minute bars in a full NSE session
const FLAT_BAR = (FLAT_BY - OPEN_MINUTE) / 5 - 1; // bar that closes at 15:15

export function tradingDay(day: string): boolean {
  const weekday = new Date(`${day}T12:00:00+05:30`).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !NSE_EQUITY_HOLIDAYS[day];
}

export function marketOpen(now = new Date()): boolean {
  const { day, minute } = istBar(now.toISOString());
  return tradingDay(day) && minute >= OPEN_MINUTE && minute < CLOSE_MINUTE;
}

export const toTick = (price: number) => Math.round(Math.floor(price * 20 + 1e-6)) / 20;

// ---------------------------------------------------------------- 1. Scanner
export type Setup = "breakout_20d" | "bull_flag" | "reclaim_ma20" | "oversold" | "oversold_bounce";
export const SETUP_LABEL: Record<Setup, string> = {
  breakout_20d: "20-din closing high breakout", bull_flag: "Bull flag", reclaim_ma20: "20-din average wapas paar",
  oversold: "Oversold (RSI < 30)", oversold_bounce: "Oversold bounce",
};

/** Daily-close rules, evaluated on the last candle. */
export function scanDaily(candles: Candle[]): Setup[] {
  const n = candles.length;
  if (n < 35) return [];
  const close = candles.map((c) => c.close);
  const rsi = buildSeries(candles).rsi;
  const sma20 = (end: number) => close.slice(end - 19, end + 1).reduce((a, b) => a + b, 0) / 20;
  const last = close[n - 1];
  const hits: Setup[] = [];
  if (last > Math.max(...close.slice(n - 21, n - 1))) hits.push("breakout_20d");
  const flag = close.slice(n - 5);
  if (close[n - 6] / close[n - 16] - 1 > 0.1 && Math.max(...flag) / Math.min(...flag) - 1 <= 0.05) hits.push("bull_flag");
  if (close[n - 2] < sma20(n - 2) && last > sma20(n - 1)) hits.push("reclaim_ma20");
  if (rsi[n - 1] < 30) hits.push("oversold");
  if (rsi[n - 2] < 30 && last > close[n - 2]) hits.push("oversold_bounce");
  return hits;
}

// ---------------------------------------------------------------- 2. Entry timer
export type EntryState = {
  status: "no_data" | "forming" | "waiting" | "triggered" | "expired";
  day: string; orHigh: number; orLow: number; level: number; last: number;
  price?: number; bar?: number; time?: string; atr: number;
};

export const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const slot = (minute: number) => (minute - OPEN_MINUTE) / 5;

/** Only closed 5-minute bars must be passed in. The trigger is the first CLOSE above the level. */
export function checkEntry(candles: Candle[], minVolumeX = 0, level?: number): EntryState {
  const bars = candles.map((c) => istBar(c.timestamp));
  const day = bars.at(-1)?.day ?? "";
  const today = candles.map((c, i) => ({ c, minute: bars[i].minute, day: bars[i].day })).filter((b) => b.day === day);
  const atr = candles.length ? buildSeries(candles).atr.at(-1)! : 0;
  const last = candles.at(-1)?.close ?? 0;
  const range = today.filter((b) => b.minute >= OPEN_MINUTE && b.minute < FIRST_ENTRY);
  const base = { day, orHigh: 0, orLow: 0, level: level ?? 0, last, atr };
  if (!today.length) return { ...base, status: "no_data" };
  if (range.length < 3) return { ...base, status: today.at(-1)!.minute < FIRST_ENTRY ? "forming" : "no_data" };
  const orHigh = Math.max(...range.map((b) => b.c.high));
  const orLow = Math.min(...range.map((b) => b.c.low));
  const target = level ?? orHigh;
  const rangeVolume = range.reduce((s, b) => s + b.c.volume, 0) / range.length;
  const hit = today.find((b) => b.minute >= FIRST_ENTRY && b.minute + 5 <= LAST_ENTRY && b.c.close > target &&
    b.c.volume >= rangeVolume * minVolumeX);
  const state = { ...base, orHigh, orLow, level: target };
  if (hit) return { ...state, status: "triggered", price: hit.c.close, bar: slot(hit.minute), time: clock(hit.minute + 5) };
  return { ...state, status: today.at(-1)!.minute + 5 >= LAST_ENTRY ? "expired" : "waiting" };
}

// ---------------------------------------------------------------- 3. Exit planner
export type StopRule = "or-mid" | "or-low" | "atr" | "pct";
export type Plan = { entry: number; stop: number; target: number; risk: number; targetR: number };

export function planExit(entry: number, entryState: Pick<EntryState, "orHigh" | "orLow" | "atr">, rule: StopRule, value: number, targetR: number): Plan {
  const { orHigh, orLow, atr } = entryState;
  const raw = rule === "or-mid" ? (orHigh + orLow) / 2 : rule === "or-low" ? orLow
    : rule === "atr" ? entry - value * atr : entry * (1 - value / 100);
  const stop = toTick(raw);
  if (!(entry > 0) || !(stop > 0) || stop >= entry) throw new Error("Stop-loss entry ke neeche hona chahiye. Doosra stop rule chunein.");
  const risk = entry - stop;
  if (risk < entry * 0.0005) throw new Error("Stop bahut paas hai (0.05% se kam): normal hilne se hi lag jayega.");
  if (!(targetR > 0)) throw new Error("Target R positive hona chahiye.");
  return { entry, stop, target: Math.round((entry + targetR * risk) * 20) / 20, risk, targetR };
}

// ---------------------------------------------------------------- 4. Time machine
export type Replay = { replays: number; target: number; stop: number; neither: number; green: number; averageR: number };
export type PastTrades = { sessions: number; triggered: number; target: number; stop: number; close: number; averageR: number };

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Past sessions with every 5-minute bar present, before `beforeDay`. */
export function fullSessions(candles: Candle[], beforeDay: string): Candle[][] {
  const days = new Map<string, Candle[]>();
  for (const c of candles) {
    const { day, minute } = istBar(c.timestamp);
    if (day >= beforeDay || minute < OPEN_MINUTE || minute >= CLOSE_MINUTE) continue;
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(c);
  }
  return [...days.values()].filter((d) => d.length === SESSION_BARS);
}

/** Rebuilds the rest of the day from past bars at the same time of day. Stop is checked before target. */
export function simulate(sessions: Candle[][], plan: Plan, entryBar: number, replays = 10000, seed = 19): Replay {
  if (sessions.length < 10) throw new Error("Time Machine ko kam se kam 10 poore trading din chahiye.");
  if (entryBar >= FLAT_BAR) throw new Error("15:15 ke baad replay ke liye koi bar nahi bacha.");
  const pool = Array.from({ length: SESSION_BARS }, (_, i) => i === 0 ? [] : sessions.map((d) => {
    const prev = d[i - 1].close;
    return [d[i].high / prev, d[i].low / prev, d[i].close / prev] as const;
  }));
  const random = seeded(seed);
  let target = 0, stop = 0, neither = 0, green = 0, totalR = 0;
  for (let n = 0; n < replays; n += 1) {
    let price = plan.entry, outcome = 0;
    for (let i = entryBar + 1; i <= FLAT_BAR; i += 1) {
      const at = Math.min(SESSION_BARS - 1, Math.max(1, i + Math.floor(random() * 5) - 2));
      const [high, low, close] = pool[at][Math.floor(random() * pool[at].length)];
      if (price * low <= plan.stop) { outcome = -1; break; }
      if (price * high >= plan.target) { outcome = 1; break; }
      price *= close;
    }
    if (outcome === 1) { target += 1; green += 1; totalR += plan.targetR; }
    else if (outcome === -1) { stop += 1; totalR -= 1; }
    else { neither += 1; if (price > plan.entry) green += 1; totalR += (price - plan.entry) / plan.risk; }
  }
  const p = (v: number) => (v / replays) * 100;
  return { replays, target: p(target), stop: p(stop), neither: p(neither), green: p(green), averageR: totalR / replays };
}

/** The same opening-range rule on every past session. */
export function pastTrades(sessions: Candle[][], rule: StopRule, value: number, targetR: number): PastTrades {
  let triggered = 0, target = 0, stop = 0, close = 0, totalR = 0;
  for (const day of sessions) {
    const range = day.slice(0, 3);
    const orHigh = Math.max(...range.map((c) => c.high)), orLow = Math.min(...range.map((c) => c.low));
    const at = day.findIndex((c, i) => i >= 3 && i < slot(LAST_ENTRY) && c.close > orHigh);
    if (at < 0) continue;
    let plan: Plan;
    try { plan = planExit(day[at].close, { orHigh, orLow, atr: buildSeries(day.slice(0, at + 1)).atr.at(-1)! }, rule, value, targetR); }
    catch { continue; }
    triggered += 1;
    let r: number | null = null;
    for (const c of day.slice(at + 1, FLAT_BAR + 1)) {
      if (c.low <= plan.stop) { r = -1; stop += 1; break; }
      if (c.high >= plan.target) { r = targetR; target += 1; break; }
    }
    if (r === null) { r = (day[FLAT_BAR].close - plan.entry) / plan.risk; close += 1; }
    totalR += r;
  }
  return { sessions: sessions.length, triggered, target, stop, close, averageR: triggered ? totalR / triggered : 0 };
}

export function verdict(replay: Replay, targetR: number): string {
  const decided = replay.target + replay.stop;
  if (decided === 0) return "Kisi replay mein stop ya target nahi laga; 15:15 ka bhav hi faisla karega.";
  const edge = replay.target / decided - 1 / (1 + targetR);
  if (Math.abs(edge) < 0.05) return "Lagbhag coin-flip: koi khaas edge nahi.";
  return edge > 0 ? "Jhukav target ki taraf (simulation hai, guarantee nahi)." : "Jhukav stop-loss ki taraf: is trade se bachna behtar.";
}

// ---------------------------------------------------------------- 5 and 6. Budget and risk
export type Limits = {
  capital: number; cashBufferPct: number; maxLossPerTrade: number; maxPositionPct: number;
  maxDailyLoss: number; maxTradesPerDay: number; minRewardRisk: number; blocked: string;
};
export const DEFAULT_LIMITS: Limits = {
  capital: 100000, cashBufferPct: 10, maxLossPerTrade: 1000, maxPositionPct: 75,
  maxDailyLoss: 3000, maxTradesPerDay: 3, minRewardRisk: 1, blocked: "",
};
export type Position = {
  id: string; symbol: string; symbolToken: string; quantity: number; entryPrice: number; stopLoss: number;
  targetPrice: number; markPrice: number; status: "open" | "closed"; openedAt: string; closedAt?: string; exitPrice?: number;
};

export function cashFree(limits: Limits, book: Position[]): number {
  const realized = book.reduce((s, t) => s + (t.status === "closed" ? (t.exitPrice! - t.entryPrice) * t.quantity : 0), 0);
  const invested = book.reduce((s, t) => s + (t.status === "open" ? t.entryPrice * t.quantity : 0), 0);
  return limits.capital + realized - invested;
}

/** Whole shares inside four limits; says which limit decided the size. */
export function sizeTrade(limits: Limits, plan: Plan, cash: number): { quantity: number; decidedBy: string; maxLoss: number } {
  const options = [
    { quantity: Math.floor(limits.maxLossPerTrade / plan.risk), decidedBy: "max loss per trade" },
    { quantity: Math.floor((limits.capital * limits.maxPositionPct) / 100 / plan.entry), decidedBy: "max position size" },
    { quantity: Math.floor((cash - (limits.capital * limits.cashBufferPct) / 100) / plan.entry), decidedBy: "cash (buffer ke baad)" },
  ].sort((a, b) => a.quantity - b.quantity);
  const quantity = Math.max(0, options[0].quantity);
  return { quantity, decidedBy: options[0].decidedBy, maxLoss: quantity * plan.risk };
}

/** Empty list = PASS. Every reason in the list is a BLOCK. */
export function checkRisk(limits: Limits, order: { symbol: string; quantity: number; plan: Plan }, book: Position[], now = new Date()): string[] {
  const { day, minute } = istBar(now.toISOString());
  const { symbol, quantity, plan } = order;
  const blocks: string[] = [];
  const today = book.filter((t) => istBar(t.openedAt).day === day);
  const lost = -book.reduce((s, t) => s + (t.status === "closed" && istBar(t.closedAt!).day === day
    ? Math.min(0, (t.exitPrice! - t.entryPrice) * t.quantity) : 0), 0);
  const openRisk = book.reduce((s, t) => s + (t.status === "open" ? (t.entryPrice - t.stopLoss) * t.quantity : 0), 0);
  const loss = plan.risk * quantity;
  if (!tradingDay(day) || minute < FIRST_ENTRY || minute >= LAST_ENTRY) blocks.push("Naya entry sirf trading din par 09:30 se 15:00 ke beech.");
  if (quantity < 1) blocks.push("Quantity 1 se kam hai: stop door hai ya budget chhota hai.");
  if (!(plan.stop > 0 && plan.stop < plan.entry)) blocks.push("Stop-loss zaroori hai.");
  if (loss > limits.maxLossPerTrade + 0.01) blocks.push("Stop par loss aapki max loss per trade se zyada hai.");
  if ((plan.target - plan.entry) / plan.risk < limits.minRewardRisk - 0.001) blocks.push(`Reward:risk ${limits.minRewardRisk} se kam hai.`);
  if (today.length >= limits.maxTradesPerDay) blocks.push(`Aaj ke ${limits.maxTradesPerDay} trades ho chuke.`);
  if (lost + openRisk + loss > limits.maxDailyLoss + 0.01) blocks.push("Daily loss limit paar ho jayegi.");
  if (book.some((t) => t.status === "open" && t.symbol === symbol)) blocks.push("Is stock mein position pehle se khuli hai.");
  if (limits.blocked.toUpperCase().split(/[,\s]+/).includes(symbol.replace(/-EQ$/, "").toUpperCase())) blocks.push("Ye stock aapki blocked list mein hai.");
  if (quantity * plan.entry > cashFree(limits, book) - (limits.capital * limits.cashBufferPct) / 100 + 0.01) blocks.push("Itna virtual cash nahi hai.");
  return blocks;
}

// ---------------------------------------------------------------- 8. Paper broker: auto exit
export function exitSignal(t: Position, price: number, now = new Date()): "stop" | "target" | "flat" | null {
  if (t.status !== "open" || !(price > 0) || !marketOpen(now)) return null;
  if (price <= t.stopLoss) return "stop";
  if (price >= t.targetPrice) return "target";
  const current = istBar(now.toISOString());
  return current.minute >= FLAT_BY || istBar(t.openedAt).day < current.day ? "flat" : null;
}

// ---------------------------------------------------------------- 9. Alerts
export type AlertType = "above" | "below" | "pct_move" | "time";
export type Alert = { id: string; type: AlertType; symbol: string; token: string; value: number; lastRang?: string };

/** Each alert rings at most once per trading day. */
export function alertRings(a: Alert, quote: { ltp: number; close?: number } | undefined, now = new Date()): boolean {
  const { day, minute } = istBar(now.toISOString());
  if (a.lastRang === day || !tradingDay(day)) return false;
  if (a.type === "time") return minute >= a.value && minute < CLOSE_MINUTE;
  if (!quote || !marketOpen(now)) return false;
  if (a.type === "above") return quote.ltp >= a.value;
  if (a.type === "below") return quote.ltp <= a.value;
  return Boolean(quote.close) && Math.abs(quote.ltp / quote.close! - 1) * 100 >= a.value;
}
