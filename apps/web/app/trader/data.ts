import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Candle } from "../analysis-engine";

export type Instrument = { exchange: string; symbol: string; name: string | null; symbol_token: string; lot_size: number; expiry_date: string | null; strike_price: number | null };
export type Quote = { ltp: number; close?: number };

export const NIFTY_STOCKS = "RELIANCE, HDFCBANK, ICICIBANK, INFY, TCS, SBIN, BHARTIARTL, ITC, LT, AXISBANK, KOTAKBANK, HINDUNILVR, BAJFINANCE, MARUTI, SUNPHARMA, TITAN, ASIANPAINT, ULTRACEMCO, NTPC, POWERGRID";
export const INDICES: Record<string, string> = { NIFTY: "99926000", BANKNIFTY: "99926009" };
export const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
export const errorText = (reason: unknown) => (reason instanceof Error ? reason.message : "Kuch galat hua.");
export const symbolList = (value: string, max = 50) =>
  [...new Set(value.toUpperCase().split(/[,\s]+/).map((v) => v.replace(/-EQ$/, "")).filter(Boolean))].slice(0, max);

let supabase: SupabaseClient | null = null;
export function db() {
  supabase ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  return supabase;
}

export const istStamp = (date: Date) => date.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16);

async function angel(body: Record<string, unknown>) {
  const { data } = await db().auth.getSession();
  if (!data.session) throw new Error("Dobara sign in karein.");
  const response = await fetch("/api/angel-one/market-data", {
    method: "POST",
    headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Angel One se data nahi mila.");
  return result;
}

/** Closed candles only: the one still forming is dropped. */
export async function fetchCandles(instrument: Instrument, interval: "FIVE_MINUTE" | "ONE_DAY", days: number, keepForming = false): Promise<Candle[]> {
  const now = new Date();
  const result = await angel({ action: "candles", exchange: instrument.exchange, symbolToken: instrument.symbol_token, interval,
    fromDate: istStamp(new Date(now.getTime() - days * 86400000)), toDate: istStamp(now) });
  const candles = (result.candles ?? []) as Candle[];
  if (interval === "FIVE_MINUTE") return keepForming ? candles : candles.filter((c) => Date.parse(c.timestamp) + 300000 <= now.getTime());
  const today = istStamp(now).slice(0, 10);
  const closed = istStamp(now).slice(11) >= "15:30";
  return candles.filter((c) => closed || c.timestamp.slice(0, 10) !== today);
}

/** Live NSE prices keyed by symbol token (max 50 per request). */
export async function fetchQuotes(tokens: string[]): Promise<Map<string, Quote>> {
  const result = await angel({ action: "quote", mode: "FULL", exchangeTokens: { NSE: [...new Set(tokens)].slice(0, 50) } });
  const map = new Map<string, Quote>();
  for (const q of (result.data?.fetched ?? []) as Array<Record<string, unknown>>) {
    const ltp = Number(q.ltp), close = Number(q.close);
    if (ltp > 0) map.set(String(q.symbolToken), { ltp, close: close > 0 ? close : undefined });
  }
  return map;
}

export async function findStock(name: string): Promise<Instrument> {
  if (INDICES[name]) return { exchange: "NSE", symbol: name, name, symbol_token: INDICES[name], lot_size: 1, expiry_date: null, strike_price: null };
  const params = new URLSearchParams({ q: name, exchange: "NSE", segment: "equity", limit: "50" });
  const response = await fetch(`/api/instruments?${params}`);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Instrument search fail.");
  const found = (result.instruments as Instrument[]).find((r) => r.symbol.toUpperCase() === `${name}-EQ`);
  if (!found) throw new Error("NSE equity symbol nahi mila.");
  return found;
}

/** Android Chrome throws on `new Notification`, so a failed pop-up must never break the page. */
export function notify(text: string) {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("BharatTrader", { body: text });
  } catch { /* the on-screen message is still shown */ }
}
