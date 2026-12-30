import { NextRequest, NextResponse } from "next/server";
import { parseNseDate } from "../../../nse-date";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FEEDS = [
  {
    key: "insider-trading",
    label: "Insider trading disclosures",
    url: "https://nsearchives.nseindia.com/content/RSS/InsiderTrading.xml",
  },
  {
    key: "shareholding-pattern",
    label: "Shareholding pattern disclosures",
    url: "https://nsearchives.nseindia.com/content/RSS/Shareholding_Pattern.xml",
  },
] as const;

type Disclosure = {
  id: string;
  category: string;
  title: string;
  summary: string;
  url: string;
  publishedAt: string | null;
};

function decodeXml(value: string) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/\s+/g, " ")
    .trim();
}

function readTag(item: string, name: string) {
  const expression = new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i");
  const match = item.match(expression);
  return match ? decodeXml(match[1]) : "";
}

function safeNseUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "nseindia.com" || url.hostname.endsWith(".nseindia.com"))
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

async function readFeed(feed: (typeof FEEDS)[number], query: string): Promise<{ items: Disclosure[]; error?: string }> {
  try {
    const response = await fetch(feed.url, {
      headers: {
        "User-Agent": "Mozilla/5.0 BharatTraderAI/1.0",
        Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const xml = await response.text();
    const items = [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)]
      .map((match): Disclosure | null => {
        const item = match[1];
        const title = readTag(item, "title");
        const summary = readTag(item, "description").slice(0, 700);
        const url = safeNseUrl(readTag(item, "link"));
        const rawDate = readTag(item, "pubDate");
        const timestamp = parseNseDate(rawDate);
        if (!title || !url) return null;
        return {
          id: feed.key + ":" + url,
          category: feed.label,
          title,
          summary,
          url,
          publishedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
        };
      })
      .filter((item): item is Disclosure => item !== null)
      .filter((item) => !query || (item.title + " " + item.summary).toUpperCase().includes(query));
    return { items };
  } catch (error) {
    return { items: [], error: error instanceof Error ? error.message : "Feed unavailable" };
  }
}

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("query") ?? "";
  const query = raw.trim().toUpperCase();
  if (query && !/^[A-Z0-9][A-Z0-9 .&-]{0,29}$/.test(query)) {
    return NextResponse.json({ error: "Enter a valid NSE symbol or company name." }, { status: 400 });
  }

  const results = await Promise.all(FEEDS.map((feed) => readFeed(feed, query)));
  const items = results.flatMap((result) => result.items)
    .sort((a, b) => Date.parse(b.publishedAt ?? "") - Date.parse(a.publishedAt ?? ""))
    .slice(0, 50);
  const failedFeeds = results.flatMap((result, index) => result.error ? [{ feed: FEEDS[index].label, error: result.error }] : []);

  if (failedFeeds.length === FEEDS.length) {
    return NextResponse.json({
      error: "NSE insider/shareholding RSS feeds are temporarily unavailable.",
      query,
      failedFeeds,
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }

  return NextResponse.json({
    query,
    source: "NSE India dedicated Insider Trading and Shareholding Pattern RSS feeds",
    sourceUrl: "https://www.nseindia.in/static/rss-feed",
    fetchedAt: new Date().toISOString(),
    count: items.length,
    items,
    failedFeeds,
    note: "NSE RSS items may show company names rather than trading symbols. Search by full company name if a symbol returns no match. Feed availability and publication timing depend on NSE and RSS delivery.",
    disclaimer: "These are exchange disclosure links, not proof of wrongdoing, not a measure of net buying/selling, and not trading signals. Open each original filing and verify the transaction details, dates, persons and quantities.",
  }, { headers: { "Cache-Control": "public, s-maxage=180, stale-while-revalidate=300" } });
}
