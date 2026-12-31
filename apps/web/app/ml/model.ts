/**
 * Small logistic regression that estimates whether a trade taken now (next candle open, engine
 * stop/target, out by 15:15) ends in profit after costs. Trained on older days, judged on newer ones.
 */
import { buildSeries, levels, RULES, type Candle, type Series, type Side } from "../analysis-engine.ts";

export type ModelReport = {
  side: Side; chance: number; trainDays: number; testDays: number; testSamples: number;
  baseWinRate: number; baseR: number; picked: number; pickedWinRate: number; pickedR: number; useful: boolean;
};

function features(candles: Candle[], s: Series, i: number): number[] {
  const c = candles[i], atr = s.atr[i] || c.close * 0.001;
  const window = candles.slice(i - 19, i + 1);
  const high = Math.max(...window.map((p) => p.high)), low = Math.min(...window.map((p) => p.low));
  const move = (back: number) => (c.close - candles[i - back].close) / atr;
  return [
    (s.ema20[i] - s.ema50[i]) / atr, (c.close - s.ema20[i]) / atr, (s.rsi[i] - 50) / 50,
    move(1), move(3), move(12), (c.close - low) / (high - low || 1) - 0.5,
    Math.min(s.volumeRatio[i] ?? 1, 5) - 1, (c.close - (s.vwap[i] ?? c.close)) / atr, (s.bars[i].minute - 735) / 180,
  ];
}

/** Result in R of a trade signalled at bar i; null when the day ends before it can be judged. */
function outcome(candles: Candle[], s: Series, i: number, side: Side): number | null {
  const start = i + 1;
  if (start >= candles.length || s.bars[start].day !== s.bars[i].day) return null;
  const plan = levels(side, candles[start].open, s.atr[i]);
  const up = side === "BUY";
  for (let j = start; j < candles.length && s.bars[j].day === s.bars[i].day; j += 1) {
    const c = candles[j];
    let exit: number | null = null;
    if (up ? c.low <= plan.stop : c.high >= plan.stop) exit = up ? Math.min(c.open, plan.stop) : Math.max(c.open, plan.stop);
    else if (up ? c.high >= plan.target : c.low <= plan.target) exit = plan.target;
    else if (s.bars[j].minute >= 910) exit = c.close;
    if (exit !== null) return ((up ? 1 : -1) * (exit - plan.entry) - (plan.entry * RULES.costPercent) / 100) / plan.risk;
  }
  return null;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const predict = (w: number[], x: number[]) => sigmoid(x.reduce((sum, v, k) => sum + v * w[k + 1], w[0]));

function fit(rows: number[][], labels: number[]): number[] {
  const w = new Array(rows[0].length + 1).fill(0);
  for (let step = 0; step < 300; step += 1) {
    const gradient = new Array(w.length).fill(0);
    rows.forEach((x, n) => {
      const error = predict(w, x) - labels[n];
      gradient[0] += error;
      x.forEach((v, k) => { gradient[k + 1] += error * v; });
    });
    for (let k = 0; k < w.length; k += 1) w[k] -= 0.3 * (gradient[k] / rows.length + (k ? 0.01 * w[k] : 0));
  }
  return w;
}

/** `candles` must be closed 5-minute candles. Returns null when there is too little data. */
export function trainModel(candles: Candle[], side: Side): ModelReport | null {
  if (candles.length < 500) return null;
  const s = buildSeries(candles);
  const samples: { day: string; x: number[]; r: number }[] = [];
  for (let i = RULES.warmup; i < candles.length; i += 1) {
    if (s.bars[i].minute < 570 || s.bars[i].minute > 885) continue;
    const r = outcome(candles, s, i, side);
    if (r !== null) samples.push({ day: s.bars[i].day, x: features(candles, s, i), r });
  }
  const days = [...new Set(samples.map((v) => v.day))];
  if (days.length < 20) return null;
  const split = days[Math.floor(days.length * 0.7)]; // whole days, so no trade crosses the split
  const train = samples.filter((v) => v.day < split), test = samples.filter((v) => v.day >= split);
  const size = train[0].x.length;
  const mean = Array.from({ length: size }, (_, k) => train.reduce((a, v) => a + v.x[k], 0) / train.length);
  const spread = mean.map((m, k) => Math.sqrt(train.reduce((a, v) => a + (v.x[k] - m) ** 2, 0) / train.length) || 1);
  const scale = (x: number[]) => x.map((v, k) => Math.max(-4, Math.min(4, (v - mean[k]) / spread[k])));
  const trainRows = train.map((v) => scale(v.x));
  const w = fit(trainRows, train.map((v) => (v.r > 0 ? 1 : 0)));
  // "Picked" = chance in the model's own top fifth, with the cut-off taken from training data only.
  const ranked = trainRows.map((x) => predict(w, x)).sort((a, b) => a - b);
  const cut = ranked[Math.floor(ranked.length * 0.8)];
  const picked = test.filter((v) => predict(w, scale(v.x)) >= cut);
  const win = (list: typeof test) => (list.length ? (list.filter((v) => v.r > 0).length / list.length) * 100 : 0);
  const avg = (list: typeof test) => (list.length ? list.reduce((a, v) => a + v.r, 0) / list.length : 0);
  return {
    side, chance: predict(w, scale(features(candles, s, candles.length - 1))) * 100,
    trainDays: days.filter((d) => d < split).length, testDays: days.filter((d) => d >= split).length, testSamples: test.length,
    baseWinRate: win(test), baseR: avg(test), picked: picked.length, pickedWinRate: win(picked), pickedR: avg(picked),
    useful: picked.length >= 30 && avg(picked) > 0 && avg(picked) > avg(test),
  };
}
