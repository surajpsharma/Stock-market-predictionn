import { db } from "./data";
import { DEFAULT_LIMITS, type Alert, type Limits, type Position } from "./engine";

const CHANGED = "trader-changed";
export const announce = () => window.dispatchEvent(new Event(CHANGED));
export function onChange(listener: () => void) {
  window.addEventListener(CHANGED, listener);
  return () => window.removeEventListener(CHANGED, listener);
}

async function userId() {
  const { data } = await db().auth.getSession();
  if (!data.session) throw new Error("Dobara sign in karein.");
  return data.session.user.id;
}

// Paper book: the existing Supabase table, private per user through RLS.
export async function loadBook(): Promise<Position[]> {
  const { data, error } = await db().from("paper_portfolio_trades").select("*").eq("user_id", await userId()).order("opened_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id, symbol: r.symbol, symbolToken: r.symbol_token ?? "", quantity: Number(r.quantity),
    entryPrice: Number(r.entry_price), stopLoss: Number(r.stop_loss), targetPrice: Number(r.target_price), markPrice: Number(r.mark_price),
    status: r.status, openedAt: r.opened_at, closedAt: r.closed_at ?? undefined, exitPrice: r.exit_price == null ? undefined : Number(r.exit_price),
  }));
}

export async function openPosition(p: { symbol: string; symbolToken: string; quantity: number; entry: number; stop: number; target: number }) {
  const { error } = await db().from("paper_portfolio_trades").insert({
    id: crypto.randomUUID(), user_id: await userId(), symbol: p.symbol, exchange: "NSE", segment: "equity", symbol_token: p.symbolToken,
    quantity: p.quantity, entry_price: p.entry, stop_loss: p.stop, target_price: p.target, mark_price: p.entry, status: "open",
    opened_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  announce();
}

/** Returns false when the position was already closed (another tab). */
export async function closePosition(id: string, price: number): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await db().from("paper_portfolio_trades")
    .update({ status: "closed", exit_price: price, mark_price: price, closed_at: now, updated_at: now })
    .eq("id", id).eq("status", "open").select("id");
  if (error) throw new Error(error.message);
  announce();
  return Boolean(data?.length);
}

// Limits and alerts stay in this browser.
function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback; } catch { return fallback; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
  announce();
}
export const loadLimits = (): Limits => ({ ...DEFAULT_LIMITS, ...read<Partial<Limits>>("trader-limits", {}) });
export const saveLimits = (limits: Limits) => write("trader-limits", limits);
export const loadAlerts = (): Alert[] => read<Alert[]>("trader-alerts", []);
export const saveAlerts = (alerts: Alert[]) => write("trader-alerts", alerts);
