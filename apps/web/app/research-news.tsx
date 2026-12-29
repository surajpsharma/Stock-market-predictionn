"use client";

import { useState } from "react";

type NewsItem = { title: string; url: string; source: string; publishedAt: string | null };
type NewsResult = { symbol: string; source: string; fetchedAt: string; count: number; items: NewsItem[]; disclaimer: string };
type FilingItem = { title: string; summary: string; url: string; publishedAt: string | null };
type FilingResult = { query: string; source: string; sourceUrl: string; fetchedAt: string; count: number; items: FilingItem[]; note: string; disclaimer: string };
type FeedTab = "headlines" | "filings";

function dateLabel(value: string | null) {
  if (!value) return "Time unavailable";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  }) + " IST" : "Time unavailable";
}

export default function ResearchNews() {
  const [symbol, setSymbol] = useState("RELIANCE-EQ");
  const [tab, setTab] = useState<FeedTab>("headlines");
  const [result, setResult] = useState<NewsResult | null>(null);
  const [filings, setFilings] = useState<FilingResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function search() {
    setBusy(true); setError("");
    if (tab === "headlines") setResult(null);
    else setFilings(null);
    try {
      const endpoint = tab === "headlines" ? "/api/research/news?symbol=" : "/api/research/announcements?query=";
      const response = await fetch(endpoint + encodeURIComponent(symbol.trim()), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load research feed.");
      if (tab === "headlines") setResult(data as NewsResult);
      else setFilings(data as FilingResult);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Research feed unavailable.");
    } finally { setBusy(false); }
  }

  return (
    <section className="scanner-results" aria-label="India market research feeds">
      <h2>India Market Research Radar</h2>
      <p className="notice">Research sources are shown separately. News headlines come from third-party publishers; exchange filings link to NSE&apos;s official RSS disclosures. Neither feed is an AI-generated buy/sell signal.</p>
      <div className="scanner-actions" role="group" aria-label="Research source">
        <button className={tab === "headlines" ? "primary-button" : "secondary-button"} type="button" onClick={() => { setTab("headlines"); setError(""); }}>Market headlines</button>
        <button className={tab === "filings" ? "primary-button" : "secondary-button"} type="button" onClick={() => { setTab("filings"); setError(""); }}>NSE announcements</button>
      </div>
      <div className="scanner-filters">
        <label>Stock / company<input value={symbol} maxLength={30} onChange={(event) => setSymbol(event.target.value)} placeholder="e.g. RELIANCE-EQ or Reliance Industries" /></label>
      </div>
      <button className="primary-button" type="button" onClick={search} disabled={busy || !symbol.trim()}>{busy ? "Fetching source…" : tab === "headlines" ? "Search headlines" : "Search NSE filings"}</button>
      {error && <p className="notice" role="alert">{error}</p>}
      {result && tab === "headlines" && <>
        <div className="scanner-actions"><strong>{result.count} headlines for {result.symbol}</strong><span className="symbol">Source: {result.source} · Fetched {dateLabel(result.fetchedAt)}</span></div>
        {result.items.length ? <div className="news-list">
          {result.items.map((item) => <article className="news-item" key={item.url}>
            <div className="scanner-actions"><span className="eyebrow">{item.source}</span><span className="symbol">{dateLabel(item.publishedAt)}</span></div>
            <h3><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a></h3>
          </article>)}
        </div> : <p className="notice">No matching headlines were returned. Try the full company name.</p>}
        <p className="symbol">{result.disclaimer}</p>
      </>}
      {filings && tab === "filings" && <>
        <div className="scanner-actions"><strong>{filings.count} NSE announcements matching {filings.query}</strong><span className="symbol">Fetched {dateLabel(filings.fetchedAt)}</span></div>
        <p className="symbol">Source: <a href={filings.sourceUrl} target="_blank" rel="noopener noreferrer">NSE India official RSS feed</a>. {filings.note}</p>
        {filings.items.length ? <div className="news-list">
          {filings.items.map((item) => <article className="news-item" key={item.url}>
            <div className="scanner-actions"><span className="eyebrow">NSE OFFICIAL DISCLOSURE</span><span className="symbol">{dateLabel(item.publishedAt)}</span></div>
            <h3><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a></h3>
            {item.summary && <p className="symbol">{item.summary}</p>}
            <p><a href={item.url} target="_blank" rel="noopener noreferrer">Open original NSE filing ↗</a></p>
          </article>)}
        </div> : <p className="notice">No matching filings found in the current NSE RSS feed. Try the full company name; symbol-only matching may not find every filing.</p>}
        <p className="symbol">{filings.disclaimer}</p>
      </>}
    </section>
  );
}
