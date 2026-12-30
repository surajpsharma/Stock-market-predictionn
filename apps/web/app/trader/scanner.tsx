"use client";

import { useRef, useState } from "react";
import { errorText, fetchCandles, findStock, money, NIFTY_STOCKS, symbolList } from "./data";
import { checkEntry, scanDaily, SETUP_LABEL } from "./engine";

type Hit = { symbol: string; price: number; matched: string };

export default function Scanner({ onPick }: { onPick: (symbol: string) => void }) {
  const [symbols, setSymbols] = useState(NIFTY_STOCKS);
  const [hits, setHits] = useState<Hit[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);

  async function scan(kind: "daily" | "orb") {
    const names = symbolList(symbols);
    stop.current = false; setBusy(true); setHits([]);
    let done = 0, failed = 0, streak = 0;
    for (const name of names) {
      if (stop.current) break;
      setStatus(`Scan: ${name} (${done + failed + 1}/${names.length})`);
      try {
        const instrument = await findStock(name);
        if (kind === "daily") {
          const candles = await fetchCandles(instrument, "ONE_DAY", 120);
          const setups = scanDaily(candles);
          if (setups.length) setHits((h) => [...h, { symbol: name, price: candles.at(-1)!.close, matched: setups.map((s) => SETUP_LABEL[s]).join(", ") }]);
        } else {
          const e = checkEntry(await fetchCandles(instrument, "FIVE_MINUTE", 7));
          if (e.status === "triggered") setHits((h) => [...h, { symbol: name, price: e.price!, matched: `Opening range breakout ${e.time} (${e.day})` }]);
        }
        done += 1; streak = 0;
      } catch (reason) {
        failed += 1; streak += 1;
        if (streak >= 5) { setStatus(`Ruk gaya: ${errorText(reason)}`); setBusy(false); return; }
      }
    }
    setStatus(`${done} scan hue${failed ? `, ${failed} ka data nahi mila` : ""}.`);
    setBusy(false);
  }

  return (
    <section className="module scanner-panel" aria-label="Chart scanner">
      <p className="notice">Rule se match hone wale chart. Ye &quot;kharido&quot; ki salah nahi hai.</p>
      <div className="scanner-filters">
        <label>Stocks (max 50)<input value={symbols} onChange={(e) => setSymbols(e.target.value)} /></label>
        <button type="button" className="submit-btn" disabled={busy} onClick={() => void scan("daily")}>Daily scan</button>
        <button type="button" className="submit-btn" disabled={busy} onClick={() => void scan("orb")}>Opening range scan</button>
        {busy && <button type="button" className="refresh-btn" onClick={() => { stop.current = true; }}>Stop</button>}
      </div>
      {status && <p className="notice" role="status">{status}</p>}
      {hits.length > 0 && <div className="market-table-wrap"><table className="market-table"><thead><tr><th>Stock</th><th>Bhav</th><th>Setup</th><th></th></tr></thead><tbody>
        {hits.map((h) => <tr key={h.symbol}><td><strong>{h.symbol}</strong></td><td>{money.format(h.price)}</td><td>{h.matched}</td>
          <td><button type="button" className="refresh-btn" onClick={() => onPick(h.symbol)}>Trade plan</button></td></tr>)}
      </tbody></table></div>}
    </section>
  );
}
