"use client";

import { FormEvent, useEffect, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import MarketWatch from "./market-watch";
import MarketScanner from "./market-scanner";
import InstrumentExplorer from "./instrument-explorer";
import AngelOneMarketData from "./angel-one-market-data";

type View = "overview" | "scanner" | "instruments" | "charts" | "research" | "paper" | "backtesting";
type AuthView = "login" | "signup";
type UserProfile = { email?: string };

let supabase: SupabaseClient | null = null;
function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase is not configured. Please contact the administrator.");
  if (!supabase) supabase = createClient(url, key);
  return supabase;
}

const navigation: { id: View; label: string; icon: string; group: string }[] = [
  { id: "overview", label: "Overview", icon: "◫", group: "WORKSPACE" },
  { id: "scanner", label: "Market scanner", icon: "⌕", group: "MARKETS" },
  { id: "instruments", label: "Instrument explorer", icon: "▤", group: "MARKETS" },
  { id: "charts", label: "Charts & candles", icon: "⌁", group: "MARKETS" },
  { id: "research", label: "AI research", icon: "✳", group: "INTELLIGENCE" },
  { id: "paper", label: "Paper portfolio", icon: "▣", group: "SIMULATION" },
  { id: "backtesting", label: "Backtesting lab", icon: "◷", group: "SIMULATION" },
];

const pageCopy: Record<View, { eyebrow: string; title: string; description: string }> = {
  overview: { eyebrow: "MARKET OVERVIEW", title: "Your market workspace", description: "A single place to monitor Indian markets, explore instruments and research setups." },
  scanner: { eyebrow: "DISCOVER OPPORTUNITIES", title: "Market scanner", description: "Search contracts and inspect quote snapshots. Movers are shown only when freshness checks pass." },
  instruments: { eyebrow: "CONTRACT MASTER", title: "Instrument explorer", description: "Find supported equities, indices, futures and options from the synced Angel One instrument master." },
  charts: { eyebrow: "PRICE HISTORY", title: "Charts & candle data", description: "Explore NIFTY 50 historical candlesticks across intraday and daily timeframes, sourced directly from Angel One." },
  research: { eyebrow: "INTELLIGENCE WORKSPACE", title: "AI research", description: "Research tools will be enabled only when their source data, methodology and limitations are visible." },
  paper: { eyebrow: "SIMULATION ONLY", title: "Paper portfolio", description: "A virtual trading workspace. No real orders or broker execution." },
  backtesting: { eyebrow: "STRATEGY VALIDATION", title: "Backtesting lab", description: "Test strategies on historical data with costs, drawdown and out-of-sample evaluation." },
};

export default function Home() {
  const [authView, setAuthView] = useState<AuthView>("login");
  const [activeView, setActiveView] = useState<View>("overview");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [user, setUser] = useState<UserProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [configured, setConfigured] = useState(true);
  const [angelBusy, setAngelBusy] = useState(false);
  const [angelMessage, setAngelMessage] = useState("");
  const [angelProfile, setAngelProfile] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    try {
      const client = getSupabase();
      client.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null));
      const { data: listener } = client.auth.onAuthStateChange((_event, session) => {
        setUser(session?.user ?? null);
      });
      return () => listener.subscription.unsubscribe();
    } catch (error) {
      setConfigured(false);
      setMessage(error instanceof Error ? error.message : "Authentication configuration error.");
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const client = getSupabase();
      if (authView === "signup") {
        const { data, error } = await client.auth.signUp({ email: email.trim(), password });
        if (error) throw error;
        if (data.session) {
          setUser(data.user);
          setMessage("Account created. You are signed in.");
        } else {
          setMessage("Account created. If email confirmation is enabled in Supabase, check your inbox.");
        }
      } else {
        const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        setUser(data.user);
        setMessage("Signed in successfully.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not complete authentication.");
    } finally {
      setBusy(false);
    }
  }

  async function connectAngelOne() {
    setAngelBusy(true);
    setAngelMessage("");
    try {
      const { data, error } = await getSupabase().auth.getSession();
      if (error || !data.session?.access_token) throw new Error("Please sign in again before connecting Angel One.");
      const response = await fetch("/api/angel-one/connect", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session.access_token}` },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Angel One connection failed.");
      setAngelProfile(result.profile ?? {});
      setAngelMessage(result.message || "Angel One connection verified.");
    } catch (error) {
      setAngelMessage(error instanceof Error ? error.message : "Angel One connection failed.");
      setAngelProfile(null);
    } finally {
      setAngelBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      const client = getSupabase();
      const { data: sessionData } = await client.auth.getSession();
      if (sessionData.session?.access_token) {
        await fetch("/api/angel-one/connect", {
          method: "DELETE",
          headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
        }).catch(() => undefined);
      }
      const { error } = await client.auth.signOut();
      if (error) throw error;
      setAngelProfile(null);
      setUser(null);
      setActiveView("overview");
      setMessage("You have signed out.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  const currentPage = pageCopy[activeView];

  return (
    <main className="app-shell">
      {!user ? (
        <>
          <header className="auth-topbar">
            <div className="brand"><span className="brand-mark">B</span><span>BharatTrader <b>AI</b></span></div>
            <span className="mode">PAPER TRADING ONLY · LIVE ORDERS DISABLED</span>
          </header>
          <section className="auth-wrap">
            <div className="auth-copy">
              <p className="eyebrow">INDIAN MARKET INTELLIGENCE</p>
              <h1>Research with data.<br /><em>Trade in simulation.</em></h1>
              <p className="intro">A focused workspace for Indian equities, indices and derivatives — with transparent data quality, risk checks and evidence-led research.</p>
              <div className="trust-list"><span>✓ No live order placement</span><span>✓ Paper-trading first</span><span>✓ Private account workspace</span></div>
            </div>
            <form className="auth-card" onSubmit={submit}>
              <div className="auth-tabs">
                <button type="button" className={authView === "login" ? "tab active" : "tab"} onClick={() => { setAuthView("login"); setMessage(""); }}>Log in</button>
                <button type="button" className={authView === "signup" ? "tab active" : "tab"} onClick={() => { setAuthView("signup"); setMessage(""); }}>Create account</button>
              </div>
              <h2>{authView === "login" ? "Welcome back" : "Create your account"}</h2>
              <p className="form-hint">Use your email and a password of at least 8 characters.</p>
              <label htmlFor="email">Email address</label>
              <input id="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
              <label htmlFor="password">Password</label>
              <input id="password" type="password" autoComplete={authView === "login" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" />
              <button className="submit-btn" type="submit" disabled={busy || !configured}>{busy ? "Please wait…" : authView === "login" ? "Log in securely" : "Create account"}</button>
              {message && <p className="notice" role="status">{message}</p>}
              {!configured && <p className="notice error">Authentication setup is incomplete. Check deployment environment variables.</p>}
              <p className="small-print">Never share your password or broker credentials. Market research is informational and does not promise returns.</p>
            </form>
          </section>
          <footer className="auth-footer"><span>BHARATTRADER AI · RESEARCH & PAPER TRADING</span><span>Risk first · No live orders</span></footer>
        </>
      ) : (
        <div className="dashboard-layout">
          <aside className="sidebar">
            <div className="brand sidebar-brand"><span className="brand-mark">B</span><span>BharatTrader <b>AI</b></span></div>
            <div className="sidebar-status"><span className="status-dot" /> PAPER MODE ACTIVE</div>
            {(["WORKSPACE", "MARKETS", "INTELLIGENCE", "SIMULATION"] as const).map((group) => (
              <div className="nav-group" key={group}>
                <p>{group}</p>
                {navigation.filter((item) => item.group === group).map((item) => (
                  <button key={item.id} type="button" className={activeView === item.id ? "side-link active" : "side-link"} onClick={() => setActiveView(item.id)}>
                    <span className="side-icon">{item.icon}</span><span>{item.label}</span>
                    {activeView === item.id && <span className="side-active-mark" />}
                  </button>
                ))}
              </div>
            ))}
            <div className="sidebar-bottom">
              <div className="connection-card">
                <span className={angelProfile ? "connection-dot connected" : "connection-dot"} />
                <div><strong>Angel One</strong><small>{angelProfile ? "Read-only verified" : "Connection not verified"}</small></div>
              </div>
              <button className="sidebar-signout" onClick={signOut} disabled={busy}>{busy ? "Signing out…" : "↪ Sign out"}</button>
            </div>
          </aside>

          <section className="dashboard-main">
            <header className="dashboard-topbar">
              <div className="breadcrumb">BharatTrader AI <span>/</span> {currentPage.title}</div>
              <div className="topbar-right"><span className="user-chip">{user.email}</span><span className="paper-chip"><span className="status-dot" /> SIMULATION</span></div>
            </header>

            <div className="page-content">
              <div className="page-heading">
                <div><p className="eyebrow">{currentPage.eyebrow}</p><h1>{currentPage.title}</h1><p>{currentPage.description}</p></div>
                <div className="page-heading-actions">
                  <span className="market-safety-pill">READ ONLY DATA</span>
                  {activeView === "overview" && <button className="outline-btn" onClick={connectAngelOne} disabled={angelBusy}>{angelBusy ? "Verifying…" : angelProfile ? "Verify broker" : "Connect Angel One"}</button>}
                </div>
              </div>

              {angelMessage && <p className="notice" role="status">{angelMessage}</p>}
              <div className="simulation-banner"><span className="banner-icon">✓</span><div><strong>Simulation environment</strong><p>Market data is read-only. No real buy/sell orders are sent from BharatTrader AI.</p></div></div>

              {activeView === "overview" && (
                <>
                  <div className="overview-intro-grid">
                    <div className="overview-callout"><span className="callout-label">YOUR WORKSPACE</span><h2>Stay informed.<br /><em>Stay disciplined.</em></h2><p>Monitor verified market snapshots, discover contracts and move into research without mixing simulated trades with real broker activity.</p></div>
                    <div className="overview-quickstats">
                      <div className="quickstat"><span>DATA CONNECTION</span><strong>{angelProfile ? "Verified" : "Not verified"}</strong><small>Angel One · read only</small></div>
                      <div className="quickstat"><span>EXECUTION MODE</span><strong>Paper only</strong><small>Real orders disabled</small></div>
                      <div className="quickstat"><span>RESEARCH STATUS</span><strong>In progress</strong><small>Signals not enabled</small></div>
                    </div>
                  </div>
                  <MarketWatch />
                  <div className="overview-bottom-grid">
                    <button className="launch-card" onClick={() => setActiveView("scanner")}><span>⌕</span><strong>Open market scanner</strong><small>Search and scan up to 50 selected contracts</small><b>Explore →</b></button>
                    <button className="launch-card" onClick={() => setActiveView("instruments")}><span>▤</span><strong>Explore instruments</strong><small>Find equities, futures and options contracts</small><b>Explore →</b></button>
                    <button className="launch-card" onClick={() => setActiveView("charts")}><span>⌁</span><strong>Chart data lab</strong><small>Inspect historical candle API responses</small><b>Explore →</b></button>
                  </div>
                </>
              )}

              {activeView === "scanner" && <MarketScanner />}
              {activeView === "instruments" && <InstrumentExplorer />}
              {activeView === "charts" && <AngelOneMarketData onReconnect={connectAngelOne} />}

              {activeView === "research" && (
                <section className="feature-placeholder">
                  <span className="placeholder-icon">✳</span><p className="eyebrow">COMING IN A FUTURE PHASE</p><h2>Evidence before predictions</h2>
                  <p>AI research will summarize company fundamentals, exchange filings, news catalysts and technical context with source links. It will not invent target prices or promise returns.</p>
                  <div className="placeholder-list"><span>01 · Source-linked research notes</span><span>02 · Risk and uncertainty summary</span><span>03 · Model validation before any signal</span></div>
                </section>
              )}

              {activeView === "paper" && (
                <section className="feature-placeholder">
                  <span className="placeholder-icon">▣</span><p className="eyebrow">SIMULATION MODULE · NOT YET ENABLED</p><h2>Virtual portfolio workspace</h2>
                  <p>This module will track virtual cash, simulated positions, entry/exit prices, brokerage assumptions, realized and unrealized P&L. It will never transmit orders to Angel One.</p>
                  <div className="placeholder-list"><span>01 · Virtual balance and positions</span><span>02 · Trade journal and charges</span><span>03 · Daily and cumulative performance</span></div>
                </section>
              )}

              {activeView === "backtesting" && (
                <section className="feature-placeholder">
                  <span className="placeholder-icon">◷</span><p className="eyebrow">VALIDATION MODULE · NOT YET ENABLED</p><h2>Test the strategy, not the story</h2>
                  <p>Backtests will include historical candle quality checks, transaction costs, slippage assumptions, drawdown, benchmark comparison and out-of-sample results.</p>
                  <div className="placeholder-list"><span>01 · Historical strategy runs</span><span>02 · Brokerage and slippage assumptions</span><span>03 · Walk-forward and out-of-sample reports</span></div>
                </section>
              )}

              <footer className="dashboard-footer"><span>BHARATTRADER AI</span><span>Data quality first · Paper trading only · No live orders</span></footer>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
