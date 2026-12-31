import { createClient } from "@supabase/supabase-js";
import { networkInterfaces } from "node:os";
import { NextRequest, NextResponse } from "next/server";
import { isAngelOwner } from "../owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BASE_URL = "https://apiconnect.angelone.in/rest/secure/angelbroking";
const QUOTE_URL = `${BASE_URL}/market/v1/quote/`;
const CANDLE_URL = `${BASE_URL}/historical/v1/getCandleData`;
const QUOTE_EXCHANGES = new Set(["NSE", "NFO", "BSE", "BFO", "CDS", "MCX", "NCX"]);
const HISTORICAL_EXCHANGES = new Set(["NSE", "NFO", "BSE", "BFO", "MCX"]);
const INTERVAL_MAX_DAYS: Record<string, number> = {
  ONE_MINUTE: 30,
  THREE_MINUTE: 60,
  FIVE_MINUTE: 100,
  TEN_MINUTE: 100,
  FIFTEEN_MINUTE: 200,
  THIRTY_MINUTE: 200,
  ONE_HOUR: 400,
  ONE_DAY: 2000,
};
const lastRequestAt = new Map<string, number>();

function jsonError(message: string, status: number) {
  return NextResponse.json({ status: "error", error: message }, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function getNetworkIdentity() {
  let localIp = "";
  let macAddress = "";
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (!localIp) localIp = entry.address;
      if (!macAddress && /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(entry.mac) &&
          entry.mac !== "00:00:00:00:00:00") macAddress = entry.mac;
    }
  }
  return { localIp, macAddress };
}

async function verifyUser(request: NextRequest) {
  const authorization = request.headers.get("authorization") ?? "";
  const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!accessToken || !url || !key) return false;
  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getUser(accessToken);
  return !error && isAngelOwner(data.user?.email);
}

function headersFor(jwt: string) {
  const apiKey = process.env.ANGEL_API_KEY;
  const publicIp = process.env.ANGEL_PUBLIC_IP;
  const { localIp, macAddress } = getNetworkIdentity();
  if (!apiKey || !publicIp || !localIp || !macAddress) {
    throw new Error("Angel One server configuration or network identity is unavailable.");
  }
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    "X-UserType": "USER",
    "X-SourceID": "WEB",
    "X-ClientLocalIP": localIp,
    "X-ClientPublicIP": publicIp,
    "X-MACAddress": macAddress,
    "X-PrivateKey": apiKey,
    Authorization: `Bearer ${jwt}`,
  };
}

async function pace(key: string, minimumMs: number) {
  const now = Date.now();
  const wait = minimumMs - (now - (lastRequestAt.get(key) ?? 0));
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastRequestAt.set(key, Date.now());
}

function parseIstDate(value: unknown): Date | null {
  const match = typeof value === "string"
    ? /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(value)
    : null;
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const wallClock = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (wallClock.getUTCFullYear() !== year || wallClock.getUTCMonth() !== month - 1 ||
      wallClock.getUTCDate() !== day || wallClock.getUTCHours() !== hour ||
      wallClock.getUTCMinutes() !== minute) return null;
  return new Date(wallClock.getTime() - 330 * 60 * 1000);
}

export async function POST(request: NextRequest) {
  if (!(await verifyUser(request))) return jsonError("Sign in with the owner account to use Angel One market data.", 401);
  const jwt = request.cookies.get("angel_one_session")?.value;
  if (!jwt) return jsonError("Angel One is not connected. Connect your broker account first.", 401);

  let input: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return jsonError("Invalid request body.", 400);
    input = body as Record<string, unknown>;
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  try {
    const headers = headersFor(jwt);
    if (input.action === "quote") {
      const mode = typeof input.mode === "string" ? input.mode.toUpperCase() : "FULL";
      if (!["LTP", "OHLC", "FULL"].includes(mode)) return jsonError("Quote mode must be LTP, OHLC or FULL.", 400);
      const source = input.exchangeTokens;
      if (!source || typeof source !== "object" || Array.isArray(source)) return jsonError("exchangeTokens is required.", 400);
      const exchangeTokens: Record<string, string[]> = {};
      let total = 0;
      for (const [exchange, values] of Object.entries(source as Record<string, unknown>)) {
        const key = exchange.toUpperCase();
        if (!QUOTE_EXCHANGES.has(key) || !Array.isArray(values) || values.length === 0) return jsonError("Use supported exchanges and non-empty token arrays.", 400);
        const tokens = values.filter((value): value is string => typeof value === "string" && /^\d{1,12}$/.test(value));
        if (tokens.length !== values.length) return jsonError("Every symbol token must be a numeric string.", 400);
        exchangeTokens[key] = [...new Set(tokens)];
        total += exchangeTokens[key].length;
      }
      if (total < 1 || total > 50) return jsonError("A quote request must contain between 1 and 50 unique instruments.", 400);
      await pace("quote", 1000);
      const response = await fetch(QUOTE_URL, {
        method: "POST", headers, body: JSON.stringify({ mode, exchangeTokens }),
        cache: "no-store", signal: AbortSignal.timeout(15000),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok || !payload || typeof payload !== "object" || (payload as Record<string, unknown>).status !== true) {
        return jsonError("Angel One quote request failed. Check the instrument and broker API access, then retry.", 502);
      }
      return NextResponse.json({
        status: "ok", source: "Angel One SmartAPI", mode,
        fetchedAt: new Date().toISOString(),
        data: (payload as Record<string, unknown>).data ?? null,
      }, { headers: { "Cache-Control": "no-store" } });
    }

    if (input.action === "candles") {
      const exchange = typeof input.exchange === "string" ? input.exchange.toUpperCase() : "";
      const token = typeof input.symbolToken === "string" ? input.symbolToken : "";
      const interval = typeof input.interval === "string" ? input.interval.toUpperCase() : "";
      const fromDate = parseIstDate(input.fromDate);
      const toDate = parseIstDate(input.toDate);
      if (!HISTORICAL_EXCHANGES.has(exchange)) return jsonError("Historical candles are not supported for this exchange.", 400);
      if (!/^\d{1,12}$/.test(token)) return jsonError("A valid numeric symbol token is required.", 400);
      if (!(interval in INTERVAL_MAX_DAYS)) return jsonError("Unsupported candle interval.", 400);
      if (!fromDate || !toDate || toDate <= fromDate) return jsonError("Dates must use YYYY-MM-DD HH:mm (IST), with the end after the start.", 400);
      const daySpan = Math.ceil((toDate.getTime() - fromDate.getTime()) / 86400000);
      if (daySpan > INTERVAL_MAX_DAYS[interval]) return jsonError(`This interval allows at most ${INTERVAL_MAX_DAYS[interval]} days per request.`, 400);
      if (toDate.getTime() > Date.now() + 60_000) return jsonError("The end date cannot be in the future.", 400);
      // Angel One rejects bursts of historical requests, so retry twice with a longer gap.
      let payload: unknown = null;
      let failure = "";
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await pace("candles", 1800);
        const response = await fetch(CANDLE_URL, {
          method: "POST", headers,
          body: JSON.stringify({
            exchange, symboltoken: token, interval,
            fromdate: input.fromDate, todate: input.toDate,
          }),
          cache: "no-store", signal: AbortSignal.timeout(20000),
        });
        const text = await response.text();
        try { payload = JSON.parse(text); } catch { payload = null; }
        const body = (payload ?? {}) as Record<string, unknown>;
        if (response.ok && body.status === true) { failure = ""; break; }
        const reason = typeof body.message === "string" ? body.message : text;
        failure = `HTTP ${response.status} ${String(body.errorcode ?? "")} ${reason}`.replace(/\s+/g, " ").trim().slice(0, 160);
        console.warn("Angel One candle request failed:", exchange, token, failure);
        // Retrying at once only extends a rate limit; the browser waits and asks again.
        if (/access rate/i.test(failure)) return jsonError("Angel One is limiting requests. Wait a minute and try again.", 429);
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 2500 * (attempt + 1)));
      }
      if (failure) return jsonError(`Angel One historical data request failed (${failure}).`, 502);
      const rows = (payload as Record<string, unknown>).data;
      if (!Array.isArray(rows)) return jsonError("Angel One returned an invalid candle response.", 502);
      const candles = rows.map((row: unknown) => {
        if (!Array.isArray(row) || row.length !== 6 || typeof row[0] !== "string" ||
            !Number.isFinite(Date.parse(row[0]))) return null;
        const values = row.slice(1).map(Number);
        if (values.some((value) => !Number.isFinite(value)) || values.slice(0, 4).some((value) => value <= 0) || values[4] < 0) return null;
        const [open, high, low, close, volume] = values;
        if (high < Math.max(open, close, low) || low > Math.min(open, close, high) || !Number.isInteger(volume)) return null;
        return { timestamp: row[0], open, high, low, close, volume };
      });
      if (candles.some((candle) => candle === null)) return jsonError("Angel One returned malformed candle data; response was rejected.", 502);
      const validCandles = candles as Array<NonNullable<(typeof candles)[number]>>;
      if (validCandles.some((candle, index) =>
        index > 0 && Date.parse(validCandles[index - 1].timestamp) >= Date.parse(candle.timestamp)
      )) return jsonError("Angel One returned duplicate or out-of-order candle timestamps; response was rejected.", 502);
      return NextResponse.json({
        status: "ok", source: "Angel One SmartAPI", exchange, symbolToken: token, interval,
        fetchedAt: new Date().toISOString(), count: candles.length, candles,
      }, { headers: { "Cache-Control": "no-store" } });
    }

    return jsonError("Action must be quote or candles.", 400);
  } catch {
    return jsonError("Angel One market-data service is temporarily unavailable. No orders were placed.", 503);
  }
}
