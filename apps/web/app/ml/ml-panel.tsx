"use client";

import { useState } from "react";
import { errorText, fetchCandles, findStock } from "../trader/data";
import { trainModel, type ModelReport } from "./model";

export default function MlPanel() {
  const [symbol, setSymbol] = useState("RELIANCE");
  const [result, setResult] = useState<{ name: string; asOf: string; models: ModelReport[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function run() {
    setBusy(true); setMessage(""); setResult(null);
    try {
      const instrument = await findStock(symbol.trim().toUpperCase().replace(/-EQ$/, ""));
      const candles = await fetchCandles(instrument, "FIVE_MINUTE", 90);
      // Let the "working" text paint first; training takes a moment on a phone.
      await new Promise((resolve) => window.setTimeout(resolve, 50));
      const models = (["BUY", "SELL"] as const).map((side) => trainModel(candles, side)).filter((m): m is ModelReport => m !== null);
      if (!models.length) throw new Error("ML needs at least 20 days of data.");
      setResult({ name: instrument.symbol, asOf: candles[candles.length - 1].timestamp, models });
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="module scanner-panel" aria-label="ML prediction">
      <p className="notice">The model learns from older 5-minute candles and is tested on newer days. This is an estimate, not a guarantee.</p>
      <div className="scanner-filters">
        <label>NSE stock or NIFTY / BANKNIFTY<input value={symbol} onChange={(e) => setSymbol(e.target.value)} /></label>
        <button type="button" className="submit-btn" onClick={() => void run()} disabled={busy}>{busy ? "Model is learning…" : "Check with ML"}</button>
      </div>
      {message && <p className="notice error" role="alert">{message}</p>}
      {result && <>
        <h3>{result.name} · up to the {new Date(result.asOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} candle</h3>
        {result.models.map((m) => <div className="scanner-results" key={m.side}>
          <h3>{m.side}: {m.useful ? `${m.chance.toFixed(0)}% chance of profit` : "do not rely on this"}</h3>
          <p className="notice">{m.useful ? "On new data, the model's picks did better than average." : "The model found no edge on new data."}<br />
            Learned from {m.trainDays} days, tested on {m.testDays} days.<br />
            Model picked {m.picked} setups: {m.pickedWinRate.toFixed(0)}% profitable, average {m.pickedR.toFixed(2)}R.<br />
            All {m.testSamples} setups: {m.baseWinRate.toFixed(0)}% profitable, average {m.baseR.toFixed(2)}R.</p>
        </div>)}
        <p className="symbol">A setup is a trade taken on each 5-minute candle (they overlap, so real results may be weaker). 0.1% cost is deducted. Stop 1.5 ATR, target 2R, exit by 15:15.</p>
      </>}
    </section>
  );
}
