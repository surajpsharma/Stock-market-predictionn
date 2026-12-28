import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WATCHLIST = [
  { symbol: "^NSEI", name: "NIFTY 50", exchange: "INDEX" },
  { symbol: "^BSESN", name: "SENSEX", exchange: "INDEX" },
  { symbol: "RELIANCE.NS", name: "RELIANCE", exchange: "NSE" },
  { symbol: "TCS.NS", name: "TCS", exchange: "NSE" },
  { symbol: "HDFCBANK.NS", name: "HDFC BANK", exchange: "NSE" },
  { symbol: "INFY.NS", name: "INFOSYS", exchange: "NSE" },
  { symbol: "ICICIBANK.NS", name: "ICICI BANK", exchange: "NSE" },
  { symbol: "SBIN.NS", name: "STATE BANK", exchange: "NSE" },
];

type YahooChart = {
  chart?: {
    error?: { description?: string } | null;
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        regularMarketTime?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        currency?: string;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }> | null;
  };
};

async function getQuote(item: (typeof WATCHLIST)[number]) {
  const endpoint = new URL(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.symbol)}`,
  );
  endpoint.searchParams.set("range", "1d");
  endpoint.searchParams.set("interval", "5m");

  const response = await fetch(endpoint, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; BharatTraderAI/1.0)",
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new Error(`Market source returned HTTP ${response.status}`);

  const payload = (await response.json()) as YahooChart;
  const result = payload.chart?.result?.[0];
  if (!result || payload.chart?.error) {
    throw new Error(payload.chart?.error?.description || "No quote available");
  }

  const timestamps = result.timestamp ?? [];
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  let lastIndex = -1;
  for (let index = closes.length - 1; index >= 0; index -= 1) {
    if (typeof closes[index] === "number" && Number.isFinite(closes[index])) {
      lastIndex = index;
      break;
    }
  }

  const marketPrice = result.meta?.regularMarketPrice;
  const candlePrice = lastIndex >= 0 ? closes[lastIndex] : null;
  const price =
    typeof marketPrice === "number" && Number.isFinite(marketPrice)
      ? marketPrice
      : candlePrice;
  if (typeof price !== "number") throw new Error("No valid price in response");

  const previousClose = result.meta?.chartPreviousClose ?? result.meta?.previousClose ?? null;
  const change = typeof previousClose === "number" ? price - previousClose : null;
  const changePercent =
    typeof previousClose === "number" && previousClose !== 0 && change !== null
      ? (change / previousClose) * 100
      : null;
  const timestamp =
    result.meta?.regularMarketTime ??
    (lastIndex >= 0 ? timestamps[lastIndex] : null);

  return {
    ...item,
    price,
    previousClose,
    change,
    changePercent,
    currency: result.meta?.currency ?? "INR",
    timestamp,
    status: "ok" as const,
  };
}

export async function GET() {
  const quotes = await Promise.all(
    WATCHLIST.map(async (item) => {
      try {
        return await getQuote(item);
      } catch (error) {
        return {
          ...item,
          status: "unavailable" as const,
          error: error instanceof Error ? error.message : "Quote unavailable",
        };
      }
    }),
  );

  const okCount = quotes.filter((quote) => quote.status === "ok").length;
  return NextResponse.json(
    {
      source: "Yahoo Finance chart endpoint",
      sourceType: "unofficial",
      fetchedAt: new Date().toISOString(),
      freshness: "May be delayed; not an exchange-authoritative real-time feed.",
      marketDataDisclaimer:
        "Indicative research data only. Verify prices with your broker or an authorised exchange-data provider before making decisions.",
      quotes,
      status: okCount > 0 ? (okCount === quotes.length ? "ok" : "partial") : "unavailable",
    },
    {
      headers: {
        "Cache-Control": "s-maxage=60, stale-while-revalidate=120",
      },
    },
  );
}
