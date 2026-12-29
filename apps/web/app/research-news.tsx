"use client";

import { useState } from "react";

type NewsItem = { title: string; url: string; source: string; publishedAt: string | null };
type NewsResult = { symbol: string; source: string; fetchedAt: string; count: number; items: NewsItem[]; disclaimer: string };

function dateLabel(value: string | null) {
  if (!value) return "Time unavailable";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  }) + " IST" : "Time unavailable";
}

export default function ResearchNews() {
  const [symbol, setSymbol] = useState("RELIANCE-EQ");
  const [result, setResult] = useState<NewsResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function search() {
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await fetch(`/api/research/news?symbol=${encodeURIComponent(symbol.trim())}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load news headlines.");
      setResult(data as NewsResult);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "News feed unavailable.");
    } finally { setBusy(false); }
  }

  return (
    <section className="scanner-results" aria-label="India market news radar">
      <h2>India Market News Radar</h2>
      <p className="notice">Free third-party RSS headlines. Search by NSE symbol or company name. This is a source-linked news feed, not AI-generated analysis or a buy/sell signal.</p>
      <div className="scanner-filters">
        <label>Stock / company<input value={symbol} maxLength={30} onChange={(event) => setSymbol(event.target.value)} placeholder="e.g. RELIANCE-EQ or Tata Motors" /></label>
      </div>
      <button className="primary-button" type="button" onClick={search} disabled={busy || !symbol.trim()}>{busy ? "Fetching headlines…" : "Search news"}</button>
      {error && <p className="notice" role="alert">{error}</p>}
      {result && <>
        <div className="scanner-actions"><strong>{result.count} headlines for {result.symbol}</strong><span className="symbol">Source: {result.source} · Fetched {dateLabel(result.fetchedAt)}</span></div>
        {result.items.length ? <div className="news-list">
          {result.items.map((item, index) => <article className="news-item" key={item.url}>
            <div className="scanner-actions"><span className="eyebrow">{item.source}</span><span className="symbol">{dateLabel(item.publishedAt)}</span></div>
            <h3><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a></h3>
          </article>)}
        </div> : <p className="notice">No matching headlines were returned. Try the full company name.</p>}
        <p className="symbol">{result.disclaimer}</p>
      </>}
    </section>
  );
}
