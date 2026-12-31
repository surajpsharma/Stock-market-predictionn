import assert from "node:assert/strict";
import { test } from "node:test";
import { trainModel } from "../app/ml/model.ts";
import { dayTrades } from "../app/analysis-engine.ts";
import { alertRings, checkEntry, checkRisk, DEFAULT_LIMITS, exitSignal, fullSessions, pastTrades, planExit, scanDaily, simulate, sizeTrade, type Candle, type Position } from "../app/trader/engine.ts";

const at = (day: string, bar: number) => new Date(Date.parse(`${day}T09:15:00+05:30`) + bar * 300000).toISOString();
const candle = (timestamp: string, close: number, high = close + 1, low = close - 1, volume = 100): Candle => ({ timestamp, open: close, high, low, close, volume });
const day = "2026-12-29"; // Tuesday

test("entry triggers on the first close above the opening range", () => {
  const bars = [100, 101, 100, 100, 104, 106].map((c, i) => candle(at(day, i), c));
  const e = checkEntry(bars);
  assert.equal(e.status, "triggered");
  assert.equal(e.price, 104);
  assert.equal(e.time, "09:40".replace("09:40", "09:40"));
  assert.equal(checkEntry(bars.slice(0, 2)).status, "forming");
  assert.equal(checkEntry(bars.slice(0, 4)).status, "waiting");
});

test("exit plan rounds the stop and refuses bad stops", () => {
  const plan = planExit(104, { orHigh: 102, orLow: 99, atr: 2 }, "or-mid", 0, 2);
  assert.equal(plan.stop, 100.5);
  assert.equal(plan.target, 111);
  assert.throws(() => planExit(99, { orHigh: 102, orLow: 99, atr: 2 }, "or-mid", 0, 2));
});

test("time machine is repeatable and adds up to 100%", () => {
  const candles: Candle[] = [];
  for (let d = 1; d <= 12; d += 1) for (let i = 0; i < 75; i += 1)
    candles.push(candle(at(`2026-12-${String(d).padStart(2, "0")}`, i), 100 + ((i * 7 + d) % 5) * 0.3));
  const sessions = fullSessions(candles, "2026-12-29");
  assert.equal(sessions.length, 12);
  const plan = planExit(100, { orHigh: 101, orLow: 99, atr: 1 }, "pct", 1, 2);
  const a = simulate(sessions, plan, 3, 500), b = simulate(sessions, plan, 3, 500);
  assert.deepEqual(a, b);
  assert.ok(Math.abs(a.target + a.stop + a.neither - 100) < 1e-9);
  assert.equal(pastTrades(sessions, "pct", 1, 2).sessions, 12);
});

test("budget sizes to max loss, risk blocks outside limits", () => {
  const plan = planExit(100, { orHigh: 101, orLow: 99, atr: 1 }, "pct", 2, 2);
  const size = sizeTrade(DEFAULT_LIMITS, plan, 100000);
  assert.equal(size.quantity, 500);
  assert.equal(size.decidedBy, "max loss per trade");
  const open = new Date("2026-12-29T10:00:00+05:30");
  assert.deepEqual(checkRisk(DEFAULT_LIMITS, { symbol: "A-EQ", quantity: 500, plan }, [], open), []);
  assert.ok(checkRisk(DEFAULT_LIMITS, { symbol: "A-EQ", quantity: 501, plan }, [], open).length > 0);
  assert.ok(checkRisk(DEFAULT_LIMITS, { symbol: "A-EQ", quantity: 10, plan }, [], new Date("2026-12-27T10:00:00+05:30")).length > 0);
});

test("paper position exits on stop, target or 15:15, only while the market is open", () => {
  const t: Position = { id: "1", symbol: "A-EQ", symbolToken: "1", quantity: 1, entryPrice: 100, stopLoss: 98, targetPrice: 104, markPrice: 100, status: "open", openedAt: "2026-12-29T10:00:00+05:30" };
  const now = new Date("2026-12-29T11:00:00+05:30");
  assert.equal(exitSignal(t, 97, now), "stop");
  assert.equal(exitSignal(t, 105, now), "target");
  assert.equal(exitSignal(t, 101, now), null);
  assert.equal(exitSignal(t, 101, new Date("2026-12-29T15:16:00+05:30")), "flat");
  assert.equal(exitSignal(t, 97, new Date("2026-12-29T20:00:00+05:30")), null);
});

test("alerts ring once a day and the scanner finds a breakout", () => {
  const now = new Date("2026-12-29T11:00:00+05:30");
  const a = { id: "1", type: "above" as const, symbol: "A", token: "1", value: 100 };
  assert.equal(alertRings(a, { ltp: 101 }, now), true);
  assert.equal(alertRings({ ...a, lastRang: day }, { ltp: 101 }, now), false);
  const daily = Array.from({ length: 40 }, (_, i) => candle(at(day, i), i === 39 ? 120 : 100 + (i % 2)));
  assert.ok(scanDaily(daily).includes("breakout_20d"));
});

test("live chart: entry on the next candle after a signal, exit when the forming candle touches the stop", () => {
  const bars: Candle[] = [];
  for (let i = 0; i < 75; i += 1) bars.push(candle(at("2026-12-28", i), 100 + i * 0.01));
  [101, 101.1, 101.2, 101.4, 103].forEach((c, i) => bars.push(candle(at(day, i), c, c + 0.1, c - 0.1, i === 4 ? 900 : 100)));
  const forming = candle(at(day, 5), 103.1);
  const [open] = dayTrades(bars, forming);
  assert.equal(open.side, "BUY");
  assert.equal(open.plan.entry, 103.1);
  assert.equal(open.exitReason, undefined);
  const [done] = dayTrades(bars, { ...forming, low: open.plan.stop - 1 });
  assert.equal(done.exitReason, "stop");
});

test("ml model: needs enough data, and finds no edge in pure noise", () => {
  assert.equal(trainModel([], "BUY"), null);
  let seed = 7, price = 1000;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const candles: Candle[] = [];
  for (let d = 0, made = 0; made < 40; d += 1) {
    const date = new Date(Date.UTC(2026, 8, 1 + d));
    if (date.getUTCDay() % 6 === 0) continue;
    made += 1;
    for (let i = 0; i < 75; i += 1) {
      price *= 1 + (random() - 0.5) * 0.004;
      candles.push(candle(at(date.toISOString().slice(0, 10), i), price, price * 1.001, price * 0.999, 100 + Math.floor(random() * 100)));
    }
  }
  const report = trainModel(candles, "BUY")!;
  assert.ok(report.chance > 0 && report.chance < 100);
  assert.ok(report.testDays >= 10);
  assert.equal(report.useful, false);
});
