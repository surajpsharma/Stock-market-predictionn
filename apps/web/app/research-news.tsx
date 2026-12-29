"use client";

import { useMemo, useState } from "react";

type NewsItem = { title: string; url: string; source: string; publishedAt: string | null };
type NewsResult = { symbol: string; source: string; fetchedAt: string; count: number; items: NewsItem[]; disclaimer: string };
type FilingItem = { title: string; summary: string; url: string; publishedAt: string | null };
type FilingResult = { query: string; source: string; sourceUrl: string; fetchedAt: string; count: number; items: FilingItem[]; note: string; disclaimer: string };
type InsiderItem = FilingItem & { id: string; category: string };
type InsiderResult = {
  query: string;
  source: string;
  sourceUrl: string;
  fetchedAt: string;
  count: number;
  items: InsiderItem[];
  failedFeeds: { feed: string; error: string }[];
  note: string;
  disclaimer: string;
};
type FeedTab = "headlines" | "filings" | "insider";
type FilingCategory = "All categories" | "Financial results" | "Board meetings" | "Dividends & corporate actions" | "Shareholding & governance" | "Other disclosures";
type FilingWindow = "All available" | "24 hours" | "7 days" | "30 days";

const FILING_CATEGORIES: FilingCategory[] = [
  "All categories",
  "Financial results",
  "Board meetings",
  "Dividends & corporate actions",
  "Shareholding & governance",
  "Other disclosures",
];

function classifyFiling(item: FilingItem): Exclude<FilingCategory, "All categories"> {
  const text = (item.title + " " + item.summary).toLowerCase();
  if (/financial result|quarterly result|audited result|unaudited result|annual result|earnings|financial statement/.test(text)) return "Financial results";
  if (/board meeting|meeting of board|committee meeting|record date for board/.test(text)) return "Board meetings";
  if (/dividend|bonus issue|stock split|rights issue|buy.?back|capital reduction|amalgamation|demerger|scheme of arrangement|record date|ex.?date/.test(text)) return "Dividends & corporate actions";
  if (/shareholding pattern|promoter|insider|sast|pledge|encumbrance|corporate governance|related party|annual report|secretarial compliance/.test(text)) return "Shareholding & governance";
  return "Other disclosures";
}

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
  const [category, setCategory] = useState<FilingCategory>("All categories");
  const [filingWindow, setFilingWindow] = useState<FilingWindow>("All available");
  const [result, setResult] = useState<NewsResult | null>(null);
  const [filings, setFilings] = useState<FilingResult | null>(null);
  const [insider, setInsider] = useState<InsiderResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const categorizedFilings = useMemo(() => (filings?.items ?? []).map((item) => ({
    ...item,
    category: classifyFiling(item),
  })), [filings]);
  const visibleFilings = useMemo(() => {
    const cutoff = filingWindow === "24 hours" ? 24 * 60 * 60 * 1000 : filingWindow === "7 days" ? 7 * 24 * 60 * 60 * 1000 : filingWindow === "30 days" ? 30 * 24 * 60 * 60 * 1000 : null;
    return categorizedFilings.filter((item) => {
      const categoryMatches = category === "All categories" || item.category === category;
      const timestamp = item.publishedAt ? Date.parse(item.publishedAt) : Number.NaN;
      const dateMatches = cutoff === null || (Number.isFinite(timestamp) && Date.now() - timestamp <= cutoff && Date.now() >= timestamp);
      return categoryMatches && dateMatches;
    });
  }, [categorizedFilings, category, filingWindow]);
  const categoryCounts = useMemo(() => FILING_CATEGORIES.slice(1).map((name) => ({
    name,
    count: categorizedFilings.filter((item) => item.category === name).length,
  })), [categorizedFilings]);

  function exportFilingsCsv() {
    const quote = (value: string) => {
      const safe = /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
      return '"' + safe.replace(/"/g, '""') + '"';
    };
    const rows = [
      ["Category", "Published at (IST)", "Title", "Summary", "Original NSE URL"],
      ...visibleFilings.map((item) => [
        item.category,
        item.publishedAt ? new Date(item.publishedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "",
        item.title,
        item.summary,
        item.url,
      ]),
    ];
    const csv = "\uFEFF" + rows.map((row) => row.map(quote).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = "bharattrader-nse-disclosures.csv";
    anchor.click();
    URL.revokeObjectURL(objectUrl);
  }

  async function search() {
    setBusy(true); setError("");
    if (tab === "headlines") setResult(null);
    else if (tab === "filings") setFilings(null);
    else setInsider(null);
    try {
      const endpoint = tab === "headlines"
        ? "/api/research/news?symbol="
        : tab === "filings"
          ? "/api/research/announcements?query="
          : "/api/research/insider-trading?query=";
      const response = await fetch(endpoint + encodeURIComponent(symbol.trim()), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load research feed.");
      if (tab === "headlines") setResult(data as NewsResult);
      else if (tab === "filings") { setFilings(data as FilingResult); setCategory("All categories"); setFilingWindow("All available"); }
      else setInsider(data as InsiderResult);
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
        <button className={tab === "insider" ? "primary-button" : "secondary-button"} type="button" onClick={() => { setTab("insider"); setError(""); }}>Insider & ownership</button>
      </div>
      <div className="scanner-filters">
        <label>Stock / company<input value={symbol} maxLength={30} onChange={(event) => setSymbol(event.target.value)} placeholder="e.g. RELIANCE-EQ or Reliance Industries" /></label>
      </div>
      <button className="primary-button" type="button" onClick={search} disabled={busy || (tab === "headlines" && !symbol.trim())}>{busy ? "Fetching source…" : tab === "headlines" ? "Search headlines" : tab === "filings" ? "Search NSE filings" : "Search insider / ownership"}</button>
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
        <div className="filing-category-grid" aria-label="Filing category counts">
          {categoryCounts.map((item) => <div className="filing-category-card" key={item.name}><strong>{item.count}</strong><span>{item.name}</span></div>)}
        </div>
        <div className="scanner-filters filing-filter">
          <label>Disclosure category
            <select value={category} onChange={(event) => setCategory(event.target.value as FilingCategory)}>
              {FILING_CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label>Date range
            <select value={filingWindow} onChange={(event) => setFilingWindow(event.target.value as FilingWindow)}>
              {(["All available", "24 hours", "7 days", "30 days"] as FilingWindow[]).map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        </div>
        <div className="scanner-actions"><strong>{visibleFilings.length} displayed</strong><span className="symbol">Categories use transparent title/summary keyword rules.</span></div>
        <button className="secondary-button" type="button" onClick={exportFilingsCsv} disabled={!visibleFilings.length}>Export displayed filings CSV</button>
        {visibleFilings.length ? <div className="news-list">
          {visibleFilings.map((item) => <article className="news-item" key={item.url}>
            <div className="scanner-actions"><span className="eyebrow">NSE OFFICIAL DISCLOSURE · {item.category.toUpperCase()}</span><span className="symbol">{dateLabel(item.publishedAt)}</span></div>
            <h3><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a></h3>
            {item.summary && <p className="symbol">{item.summary}</p>}
            <p><a href={item.url} target="_blank" rel="noopener noreferrer">Open original NSE filing ↗</a></p>
          </article>)}
        </div> : <p className="notice">No filings match this category in the current RSS results. Try another category or the full company name.</p>}
        <p className="symbol">{filings.disclaimer}</p>
      </>}
      {insider && tab === "insider" && <>
        <div className="scanner-actions"><strong>{insider.count} insider / ownership disclosures</strong><span className="symbol">Fetched {dateLabel(insider.fetchedAt)}</span></div>
        <p className="symbol">Source: <a href={insider.sourceUrl} target="_blank" rel="noopener noreferrer">NSE India official RSS directory</a>. {insider.note}</p>
        {insider.failedFeeds.length > 0 && <p className="notice">Some feeds did not respond: {insider.failedFeeds.map((feed) => feed.feed + " (" + feed.error + ")").join(" · ")}</p>}
        {insider.items.length ? <div className="news-list">
          {insider.items.map((item) => <article className="news-item" key={item.id}>
            <div className="scanner-actions"><span className="eyebrow">NSE · {item.category.toUpperCase()}</span><span className="symbol">{dateLabel(item.publishedAt)}</span></div>
            <h3><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a></h3>
            {item.summary && <p className="symbol">{item.summary}</p>}
            <p><a href={item.url} target="_blank" rel="noopener noreferrer">Open original NSE disclosure ↗</a></p>
          </article>)}
        </div> : <p className="notice">No matching insider / shareholding disclosures were returned. Try the full company name or clear the search field to review recent feed items.</p>}
        <p className="symbol">{insider.disclaimer}</p>
      </>}
    </section>
  );
}
