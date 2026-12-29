import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function decodeXml(value: string) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/\s+/g, " ").trim();
}

function tag(item: string, name: string) {
  const match = item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return match ? decodeXml(match[1]) : "";
}

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("symbol") ?? "";
  const symbol = raw.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9 .&-]{0,29}$/.test(symbol)) {
    return NextResponse.json({ error: "Enter a valid NSE symbol or company name." }, { status: 400 });
  }

  const query = `"${symbol.replace(/-EQ$/, "")}" India stock market when:7d`;
  const url = new URL("https://news.google.com/rss/search");
  url.searchParams.set("q", query);
  url.searchParams.set("hl", "en-IN");
  url.searchParams.set("gl", "IN");
  url.searchParams.set("ceid", "IN:en");

  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "BharatTraderAI/1.0 (market research headlines)" },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`News provider returned HTTP ${response.status}.`);
    const xml = await response.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 20).map((match) => {
      const item = match[1];
      const title = tag(item, "title");
      const link = tag(item, "link");
      const source = tag(item, "source") || "Google News publisher";
      const publishedAt = tag(item, "pubDate");
      const timestamp = Date.parse(publishedAt);
      return {
        title,
        url: /^https:\/\//i.test(link) ? link : null,
        source,
        publishedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
      };
    }).filter((item) => item.title && item.url)
      .sort((a, b) => Date.parse(b.publishedAt ?? "") - Date.parse(a.publishedAt ?? ""));

    return NextResponse.json({
      symbol,
      source: "Google News RSS",
      fetchedAt: new Date().toISOString(),
      count: items.length,
      items,
      disclaimer: "Headlines are aggregated from third-party publishers. Verify the original article and exchange filings before acting; headlines are not trading signals.",
    }, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "News feed unavailable.",
      source: "Google News RSS",
      symbol,
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
