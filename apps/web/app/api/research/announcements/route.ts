import { NextRequest, NextResponse } from "next/server";
import { parseNseDate } from "../../../nse-date";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FEED_URL = "https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml";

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

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("query") ?? "";
  const query = raw.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9 .&-]{0,29}$/.test(query)) {
    return NextResponse.json({ error: "Enter a valid NSE symbol or company name." }, { status: 400 });
  }

  try {
    const response = await fetch(FEED_URL, {
      headers: {
        "User-Agent": "Mozilla/5.0 BharatTraderAI/1.0",
        Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("NSE RSS returned HTTP " + response.status + ".");
    const xml = await response.text();
    const needle = query.replace(/-EQ$/, "").replace(/\s+/g, " ").trim();
    const items = [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)]
      .map((match) => {
        const item = match[1];
        const title = readTag(item, "title");
        const description = readTag(item, "description");
        const link = safeNseUrl(readTag(item, "link"));
        const pubDate = readTag(item, "pubDate");
        const timestamp = parseNseDate(pubDate);
        return {
          title,
          summary: description.slice(0, 700),
          url: link,
          publishedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
        };
      })
      .filter((item) => item.title && item.url)
      .filter((item) => (item.title + " " + item.summary).toUpperCase().includes(needle))
      .sort((a, b) => Date.parse(b.publishedAt ?? "") - Date.parse(a.publishedAt ?? ""))
      .slice(0, 25);

    return NextResponse.json({
      query,
      source: "NSE India official RSS · Online announcements",
      sourceUrl: "https://www.nseindia.com/static/rss-feed",
      fetchedAt: new Date().toISOString(),
      count: items.length,
      items,
      note: "This feed is filtered by matching text in the published announcement title and summary. A symbol-only search may miss a filing if the exchange feed uses the company name instead.",
      disclaimer: "Exchange announcements are primary-source disclosures, not trading signals. Open the original NSE filing and verify its contents before making any decision.",
    }, { headers: { "Cache-Control": "public, s-maxage=180, stale-while-revalidate=300" } });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "NSE announcements are temporarily unavailable.",
      source: "NSE India official RSS",
      query,
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
