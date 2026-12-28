import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXCHANGES = new Set(["NSE", "NFO", "BSE", "BFO", "CDS", "MCX", "NCX"]);
const SEGMENTS = new Set(["equity", "futures", "options", "currency", "commodity", "other"]);
const SELECT = "exchange,symbol,name,segment,instrument_type,expiry_date,strike_price,option_type,lot_size,symbol_token,tick_size";

function jsonError(message: string, status: number) {
  return NextResponse.json({ status: "error", error: message }, { status });
}

function getTodayInIndia() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const rawQuery = (params.get("q") ?? "").trim().toUpperCase();
  const exchange = (params.get("exchange") ?? "").trim().toUpperCase();
  const segment = (params.get("segment") ?? "").trim().toLowerCase();
  const optionType = (params.get("optionType") ?? "").trim().toUpperCase();
  const expiry = (params.get("expiry") ?? "").trim();
  const mode = params.get("mode") ?? "search";
  const limitValue = Number(params.get("limit") ?? 25);

  if (rawQuery && (rawQuery.length < 2 || rawQuery.length > 40 || !/^[A-Z0-9 .&_-]+$/.test(rawQuery))) {
    return jsonError("Search must be 2–40 characters and contain only letters, numbers, spaces, dots, & or hyphens.", 400);
  }
  if (exchange && !EXCHANGES.has(exchange)) return jsonError("Unsupported exchange filter.", 400);
  if (segment && !SEGMENTS.has(segment)) return jsonError("Unsupported segment filter.", 400);
  if (optionType && !["CE", "PE"].includes(optionType)) return jsonError("Option type must be CE or PE.", 400);
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return jsonError("Expiry must use YYYY-MM-DD.", 400);
  if (!Number.isInteger(limitValue) || limitValue < 1 || limitValue > 50) return jsonError("Limit must be between 1 and 50.", 400);
  if (mode !== "search" && mode !== "expiries") return jsonError("Unsupported lookup mode.", 400);
  if (mode === "expiries" && (!rawQuery || segment !== "options")) {
    return jsonError("Expiry lookup requires a search query and the options segment.", 400);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !publishableKey) {
    return jsonError("Instrument search is not configured on the server.", 503);
  }

  const endpoint = new URL("/rest/v1/instruments", supabaseUrl);
  endpoint.searchParams.set("select", mode === "expiries" ? "expiry_date" : SELECT);
  endpoint.searchParams.set("is_active", "eq.true");
  endpoint.searchParams.set("order", mode === "expiries" ? "expiry_date.asc" : "expiry_date.asc.nullslast,symbol.asc");
  endpoint.searchParams.set("limit", String(mode === "expiries" ? 1000 : limitValue));

  if (rawQuery) endpoint.searchParams.set("or", `(symbol.ilike.${rawQuery}*,name.ilike.${rawQuery}*)`);
  if (exchange) endpoint.searchParams.set("exchange", `eq.${exchange}`);
  if (segment) endpoint.searchParams.set("segment", `eq.${segment}`);
  if (optionType) endpoint.searchParams.set("option_type", `eq.${optionType}`);
  if (expiry) endpoint.searchParams.set("expiry_date", `eq.${expiry}`);
  if (mode === "expiries") endpoint.searchParams.set("expiry_date", `gte.${getTodayInIndia()}`);

  try {
    const response = await fetch(endpoint, {
      headers: { apikey: publishableKey, Authorization: `Bearer ${publishableKey}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const detail = await response.text();
      console.error("Instrument catalog query failed:", response.status, detail.slice(0, 300));
      return jsonError("Instrument catalogue is temporarily unavailable.", 502);
    }

    const rows = (await response.json()) as Array<Record<string, string | number | null>>;
    if (mode === "expiries") {
      const expiries = [...new Set(rows.map((row) => row.expiry_date).filter((value): value is string => typeof value === "string"))];
      return NextResponse.json({ status: "ok", expiries, count: expiries.length, source: "Angel One instrument master" }, {
        headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" },
      });
    }

    return NextResponse.json({ status: "ok", instruments: rows, count: rows.length, source: "Angel One instrument master" }, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120" },
    });
  } catch (error) {
    console.error("Instrument catalogue request failed:", error);
    return jsonError("Could not reach the instrument catalogue. Please retry.", 503);
  }
}
