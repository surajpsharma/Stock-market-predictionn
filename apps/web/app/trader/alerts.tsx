"use client";

import { useEffect, useState } from "react";
import { errorText, findStock, money } from "./data";
import { clock, type Alert, type AlertType } from "./engine";
import { loadAlerts, onChange, saveAlerts } from "./store";

export default function Alerts() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [type, setType] = useState<AlertType>("above");
  const [symbol, setSymbol] = useState("");
  const [value, setValue] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => { setAlerts(loadAlerts()); return onChange(() => setAlerts(loadAlerts())); }, []);

  async function add() {
    setMessage("");
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission().catch(() => undefined);
      let next: Alert;
      if (type === "time") {
        const [h, m] = value.split(":").map(Number);
        if (!Number.isFinite(h) || !Number.isFinite(m)) throw new Error("Time chunein.");
        next = { id: crypto.randomUUID(), type, symbol: "", token: "", value: h * 60 + m };
      } else {
        if (!(Number(value) > 0)) throw new Error("Positive number likhein.");
        const name = symbol.trim().toUpperCase().replace(/-EQ$/, "");
        const instrument = await findStock(name);
        next = { id: crypto.randomUUID(), type, symbol: name, token: instrument.symbol_token, value: Number(value) };
      }
      saveAlerts([...loadAlerts(), next]);
      setValue("");
    } catch (reason) {
      setMessage(errorText(reason));
    }
  }

  const describe = (a: Alert) => a.type === "time" ? `Time ${clock(a.value)}` : a.type === "pct_move" ? `${a.symbol} ${a.value}% hile` : `${a.symbol} ${a.type === "above" ? "upar" : "neeche"} ${money.format(a.value)}`;
  return (
    <section className="module scanner-panel" aria-label="Price alerts">
      <p className="notice">Alert din mein ek baar bajta hai, aur <strong>sirf jab ye site khuli ho</strong>. Phone band ya tab band ho to nahi aayega.</p>
      <div className="scanner-filters">
        <label>Kab<select value={type} onChange={(e) => { setType(e.target.value as AlertType); setValue(""); }}>
          <option value="above">Bhav upar jaye</option><option value="below">Bhav neeche aaye</option><option value="pct_move">% hile</option><option value="time">Time ho jaye</option></select></label>
        {type !== "time" && <label>NSE stock<input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="RELIANCE" /></label>}
        <label>{type === "time" ? "Time (IST)" : type === "pct_move" ? "Percent" : "Bhav (₹)"}<input type={type === "time" ? "time" : "number"} value={value} onChange={(e) => setValue(e.target.value)} /></label>
        <button type="button" className="submit-btn" onClick={() => void add()}>Alert lagao</button>
      </div>
      {message && <p className="notice error">{message}</p>}
      {alerts.map((a) => <p className="notice" key={a.id}>{describe(a)}{a.lastRang ? ` · baja ${a.lastRang}` : ""}{" "}
        <button type="button" className="refresh-btn" onClick={() => saveAlerts(loadAlerts().filter((x) => x.id !== a.id))}>Hatao</button></p>)}
    </section>
  );
}
