import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, buildSeries, levels, quantityFor, replayHistory, signalAt, type Candle } from "../app/analysis-engine.ts";
import { parseNseDate } from "../app/nse-date.ts";
import { isAngelOwner } from "../app/api/angel-one/owner.ts";

function daily(closes: number[]): Candle[] {
  return closes.map((close, i) => ({
    timestamp: new Date(Date.UTC(2025, 0, 1 + i, 10)).toISOString(),
    open: i ? closes[i - 1] : close, high: close + 1, low: close - 1, close, volume: 1000,
  }));
}
const wave = Array.from({ length: 400 }, (_, i) => 100 + i * 0.3 + Math.sin(i / 4) * 5);

test("signals never change when future candles are added (no look-ahead)", () => {
  const candles = daily(wave);
  const full = buildSeries(candles);
  for (const i of [60, 150, 260]) {
    const cut = candles.slice(0, i + 1);
    assert.deepEqual(signalAt(cut, buildSeries(cut), i, "delivery"), signalAt(candles, full, i, "delivery"));
  }
});

test("delivery never emits SELL", () => {
  const candles = daily(wave.slice().reverse());
  const s = buildSeries(candles);
  for (let i = 0; i < candles.length; i += 1) assert.notEqual(signalAt(candles, s, i, "delivery")?.side, "SELL");
});

test("stop and target sit on the correct side", () => {
  const buy = levels("BUY", 100, 2), sell = levels("SELL", 100, 2);
  assert.deepEqual([buy.stop, buy.target], [97, 106]);
  assert.deepEqual([sell.stop, sell.target], [103, 94]);
});

test("history counts every closed sample once", () => {
  const candles = daily(wave);
  const h = replayHistory(candles, buildSeries(candles), "delivery", "BUY");
  assert.equal(h.samples, h.targetHits + h.stopHits + h.timeExits);
  assert.ok(h.samples > 0);
});

test("analyze rejects short or unordered data", () => {
  assert.throws(() => analyze(daily([1, 2, 3]), "delivery"));
  assert.throws(() => analyze(daily(wave).reverse(), "delivery"));
});

test("quantity respects risk, capital and lot size", () => {
  const plan = levels("BUY", 100, 2);
  assert.equal(quantityFor(100000, 1, plan), 333);
  assert.equal(quantityFor(1000, 100, plan), 10);
  assert.equal(quantityFor(100000, 1, plan, 500), 0);
});

test("NSE time without zone is IST", () => {
  assert.equal(new Date(parseNseDate("30-Dec-2026 11:00:24")).toISOString(), "2026-12-30T05:30:24.000Z");
  assert.equal(new Date(parseNseDate("Wed, 30 Dec 2026 05:30:24 GMT")).toISOString(), "2026-12-30T05:30:24.000Z");
});

test("Angel One access is closed unless the email is listed", () => {
  assert.equal(isAngelOwner("a@x.com", undefined), false);
  assert.equal(isAngelOwner("A@X.com", "a@x.com"), true);
  assert.equal(isAngelOwner("b@x.com", "a@x.com"), false);
});

test("both directions get a watch level and late intraday entries are closed", () => {
  const make = (start: number) => wave.slice(0, 80).map((close, i) => ({
    timestamp: new Date(start + i * 300000).toISOString(), open: close, high: close + 1, low: close - 1, close, volume: 1000,
  }));
  const late = analyze(make(Date.parse("2026-12-30T15:00:00+05:30") - 79 * 300000), "intraday");
  assert.equal(late.verdict, "WAIT");
  assert.equal(late.entryClosed, true);
  assert.ok(late.watch.above > late.watch.below);
});

test("a waiting stock carries a trend-side level, never a signal", () => {
  const flat = Array.from({ length: 80 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString(), open: 100 + i * 0.1, high: 120, low: 99 + i * 0.1, close: 100 + i * 0.1, volume: 1000 }));
  const result = analyze(flat, "delivery");
  assert.equal(result.verdict, "WAIT");
  assert.equal(result.pending?.side, "BUY");
  assert.equal(result.pending?.entry, 120);
  assert.ok(result.pending!.stop < 120 && result.pending!.target > 120);
});
