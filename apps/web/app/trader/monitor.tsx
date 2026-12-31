"use client";

import { useEffect, useState } from "react";
import { errorText, fetchQuotes, money, notify, type Quote } from "./data";
import { alertRings, clock, exitSignal, marketOpen } from "./engine";
import { announce, closePosition, loadAlerts, loadBook, saveAlerts } from "./store";

export const quotes = new Map<string, Quote>();

/** Runs while the site is open: auto exit for paper positions and price alerts, every 10 seconds. */
export default function Monitor() {
  const [messages, setMessages] = useState<string[]>([]);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let running = false, stopped = false;
    const say = (text: string) => { notify(text); setMessages((m) => [text, ...m].slice(0, 5)); };
    async function tick() {
      if (running || stopped) return;
      running = true;
      try {
        const alerts = loadAlerts();
        const open = marketOpen() ? (await loadBook()).filter((t) => t.status === "open" && t.symbolToken) : [];
        const tokens = [...open.map((t) => t.symbolToken), ...(marketOpen() ? alerts.filter((a) => a.type !== "time").map((a) => a.token) : [])];
        if (tokens.length) {
          for (const [token, quote] of await fetchQuotes(tokens)) quotes.set(token, quote);
          announce();
        }
        for (const t of open) {
          const price = quotes.get(t.symbolToken)?.ltp;
          const why = price ? exitSignal(t, price) : null;
          if (why && await closePosition(t.id, price!)) {
            say(`${t.symbol}: ${why === "stop" ? "stop-loss" : why === "target" ? "target" : "15:15 flat"} hit, paper position closed at ${money.format(price!)}.`);
          }
        }
        let rang = false;
        for (const a of alerts) {
          if (!alertRings(a, quotes.get(a.token))) continue;
          a.lastRang = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
          rang = true;
          say(a.type === "time" ? `Alert: ${clock(a.value)} reached.` : `Alert: ${a.symbol} ${a.type === "pct_move" ? `${a.value}% move` : `${a.type === "above" ? "above" : "below"} ${money.format(a.value)}`}.`);
        }
        if (rang) saveAlerts(alerts);
        setProblem("");
      } catch (reason) {
        setProblem(errorText(reason));
      } finally {
        running = false;
      }
    }
    void tick();
    const timer = window.setInterval(() => void tick(), 10000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, []);

  return <>
    {problem && <p className="notice error" role="alert">Auto exit and alerts are not running: {problem}</p>}
    {messages.map((m, i) => <p className="notice toast" role="alert" key={`${i}-${m}`}><span>{m}</span>
      <button type="button" aria-label="Dismiss" onClick={() => setMessages((all) => all.filter((_, k) => k !== i))}>×</button></p>)}
  </>;
}
