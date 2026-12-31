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
      if (!models.length) throw new Error("ML ke liye kam se kam 20 din ka data chahiye.");
      setResult({ name: instrument.symbol, asOf: candles[candles.length - 1].timestamp, models });
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="module scanner-panel" aria-label="ML prediction">
      <p className="notice">Model purane 5-minute candles se seekhta hai aur naye dino par parkha jata hai. Ye andaza hai, guarantee nahi.</p>
      <div className="scanner-filters">
        <label>NSE stock ya NIFTY / BANKNIFTY<input value={symbol} onChange={(e) => setSymbol(e.target.value)} /></label>
        <button type="button" className="submit-btn" onClick={() => void run()} disabled={busy}>{busy ? "Model seekh raha hai…" : "ML se check karo"}</button>
      </div>
      {message && <p className="notice error" role="alert">{message}</p>}
      {result && <>
        <h3>{result.name} · {new Date(result.asOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} ki candle tak</h3>
        {result.models.map((m) => <div className="scanner-results" key={m.side}>
          <h3>{m.side}: {m.useful ? `${m.chance.toFixed(0)}% chance fayde ka` : "is par bharosa mat karo"}</h3>
          <p className="notice">{m.useful ? "Naye data par model ke chune moke aam moko se behtar rahe." : "Naye data par model ko koi fayda (edge) nahi mila."}<br />
            Seekha {m.trainDays} din se, parkha {m.testDays} din par.<br />
            Model ke chune {m.picked} moke: {m.pickedWinRate.toFixed(0)}% fayde me, average {m.pickedR.toFixed(2)}R.<br />
            Saare {m.testSamples} moke: {m.baseWinRate.toFixed(0)}% fayde me, average {m.baseR.toFixed(2)}R.</p>
        </div>)}
        <p className="symbol">Moke = har 5-minute candle par trade lene ka hisab (aapas me milte-julte hain, isliye asli parinaam kamzor ho sakta hai). 0.1% kharch ghataya gaya hai. Stop 1.5 ATR, target 2R, 15:15 tak exit.</p>
      </>}
    </section>
  );
}
