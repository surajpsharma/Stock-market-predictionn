"use client";

import { useState } from "react";
import { createClient } from "@supabase/supabase-js";

let supabase: ReturnType<typeof createClient> | null = null;
function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase authentication is not configured.");
  if (!supabase) supabase = createClient(url, key);
  return supabase;
}

function istDate(daysAgo = 0) {
  const date = new Date(Date.now() - daysAgo * 86400000);
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
}

export default function AngelOneMarketData() {
  const [busy, setBusy] = useState<"quote" | "candles" | "">("");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<unknown>(null);

  async function requestData(action: "quote" | "candles") {
    setBusy(action);
    setMessage("");
    setResult(null);
    try {
      const { data, error } = await getSupabase().auth.getSession();
      if (error || !data.session?.access_token) throw new Error("Please sign in again.");
      const body = action === "quote"
        ? { action: "quote", mode: "FULL", exchangeTokens: { NSE: ["99926000"] } }
        : {
            action: "candles", exchange: "NSE", symbolToken: "99926000",
            interval: "FIVE_MINUTE", fromDate: istDate(5), toDate: istDate(),
          };
      const response = await fetch("/api/angel-one/market-data", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || `Market data request failed (${response.status}).`);
      setResult(payload);
      setMessage(action === "quote" ? "Angel One quote received successfully." : `Historical candles received: ${payload.count ?? 0}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not fetch Angel One market data.");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="module angel-data-panel" aria-label="Angel One market data">
      <div className="module-head"><span className="number">ANGEL ONE · READ ONLY</span><span className="status">No order access</span></div>
      <h2>Angel One market data test</h2>
      <p>Check the broker&apos;s quote and historical candle APIs using the NIFTY 50 index token. This only reads data.</p>
      <div className="angel-data-actions">
        <button className="submit-btn" type="button" onClick={() => void requestData("quote")} disabled={Boolean(busy)}>
          {busy === "quote" ? "Fetching quote…" : "Test live quote"}
        </button>
        <button className="refresh-btn" type="button" onClick={() => void requestData("candles")} disabled={Boolean(busy)}>
          {busy === "candles" ? "Fetching candles…" : "Load 5-minute candles"}
        </button>
      </div>
      {message && <p className={result ? "notice" : "notice error"} role="status">{message}</p>}
      {result !== null && <pre className="angel-data-result">{JSON.stringify(result, null, 2)}</pre>}
    </section>
  );
}
