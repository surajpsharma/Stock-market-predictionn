"use client";

import { FormEvent, useEffect, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import ResearchNews from "./research-news";
import AnalyzePanel from "./analyze-panel";
import Scanner from "./trader/scanner";
import TradeDesk from "./trader/desk";
import Portfolio from "./trader/portfolio";
import Alerts from "./trader/alerts";
import Monitor from "./trader/monitor";
import LiveChart from "./trader/live";
import MlPanel from "./ml/ml-panel";

type View = "ml" | "live" | "analyze" | "scanner" | "trade" | "paper" | "alerts" | "research";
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
  { id: "live", label: "Live chart", icon: "⌁", group: "WORKSPACE" },
  { id: "analyze", label: "Analyze (Buy / Sell)", icon: "◎", group: "WORKSPACE" },
  { id: "scanner", label: "Scanner", icon: "⌕", group: "TRADE" },
  { id: "trade", label: "Trade plan", icon: "◷", group: "TRADE" },
  { id: "paper", label: "Paper broker", icon: "▣", group: "TRADE" },
  { id: "alerts", label: "Alerts", icon: "✳", group: "TRADE" },
  { id: "ml", label: "ML prediction", icon: "✧", group: "INTELLIGENCE" },
  { id: "research", label: "News & insider", icon: "▤", group: "INTELLIGENCE" },
];

const pageCopy: Record<View, { eyebrow: string; title: string; description: string }> = {
  ml: { eyebrow: "MACHINE LEARNING", title: "ML prediction", description: "Model ka andaza, aur naye data par wo kitna sahi raha." },
  live: { eyebrow: "LIVE CANDLES", title: "Live chart", description: "Chalti candle par entry, stop-loss, target aur exit." },
  analyze: { eyebrow: "ONE CLICK ANALYSIS", title: "Analyze", description: "Intraday, delivery aur F&O ke liye entry, stop-loss, target aur history." },
  scanner: { eyebrow: "CHART SCANNER", title: "Scanner", description: "Breakout, flag aur oversold setup wale stocks." },
  trade: { eyebrow: "ENTRY · EXIT · TIME MACHINE · RISK", title: "Trade plan", description: "Ek stock, ek plan: entry se paper order tak." },
  paper: { eyebrow: "PAPER BROKER", title: "Paper broker", description: "Virtual positions, auto stop-loss aur target." },
  alerts: { eyebrow: "PRICE ALERTS", title: "Alerts", description: "Bhav, percent move ya time par alert." },
  research: { eyebrow: "NEWS MONITOR · INSIDER TRACKER", title: "News & insider", description: "News headlines aur NSE filings, apne original source links ke saath." },
};

export default function Home() {
  const [authView, setAuthView] = useState<AuthView>("login");
  const [activeView, setActiveView] = useState<View>("live");
  const [picked, setPicked] = useState("");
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
      setActiveView("analyze");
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
            {(["WORKSPACE", "TRADE", "INTELLIGENCE"] as const).map((group) => (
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
              <div className="topbar-right"><span className="account-box"><span className="user-chip">{user.email}</span><button type="button" className="topbar-signout" onClick={signOut} disabled={busy}>{busy ? "Signing out…" : "Log out"}</button></span><span className="paper-chip"><span className="status-dot" /> SIMULATION</span></div>
            </header>

            <div className="page-content">
              <div className="page-heading">
                <div><p className="eyebrow">{currentPage.eyebrow}</p><h1>{currentPage.title}</h1><p>{currentPage.description}</p></div>
                <div className="page-heading-actions">
                  <span className="market-safety-pill">READ ONLY DATA</span>
                  <button className="outline-btn" onClick={connectAngelOne} disabled={angelBusy}>{angelBusy ? "Verifying…" : angelProfile ? "Verify broker" : "Connect Angel One"}</button>
                </div>
              </div>

              {angelMessage && <p className="notice" role="status">{angelMessage}</p>}
              <div className="simulation-banner"><span className="banner-icon">✓</span><div><strong>Simulation environment</strong><p>Market data is read-only. No real buy/sell orders are sent from BharatTrader AI.</p></div></div>

              <Monitor />
              {activeView === "ml" && <MlPanel />}
              {activeView === "live" && <LiveChart />}
              {activeView === "analyze" && <AnalyzePanel onConnect={connectAngelOne} />}
              {activeView === "scanner" && <Scanner onPick={(symbol) => { setPicked(symbol); setActiveView("trade"); }} />}
              {activeView === "trade" && <TradeDesk key={picked} initialSymbol={picked} />}
              {activeView === "paper" && <Portfolio />}
              {activeView === "alerts" && <Alerts />}
              {activeView === "research" && <ResearchNews />}

              <footer className="dashboard-footer"><span>BHARATTRADER AI</span><span>Data quality first · Paper trading only · No live orders</span></footer>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
