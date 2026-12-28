"use client";

import { FormEvent, useEffect, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import MarketWatch from "./market-watch";
import InstrumentExplorer from "./instrument-explorer";

type View = "login" | "signup";
type UserProfile = { email?: string };

let supabase: SupabaseClient | null = null;
function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase is not configured. Please contact the administrator.");
  if (!supabase) supabase = createClient(url, key);
  return supabase;
}

const modules = [
  ["01", "Market scanner", "NSE / BSE watchlists, indices and market breadth", "Market feed added"],
  ["02", "News intelligence", "Company news, disclosures and verified catalysts", "Coming next"],
  ["03", "Options research", "Long CE / PE research with lot-aware risk sizing", "Paper only"],
  ["04", "ML intelligence", "Walk-forward evaluated models and probability estimates", "No trained model yet"],
  ["05", "Paper portfolio", "Simulated orders, positions, charges and P&L", "Paper only"],
  ["06", "Backtesting lab", "Historical strategy tests with costs and drawdown", "Coming next"],
];

export default function Home() {
  const [view, setView] = useState<View>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [user, setUser] = useState<UserProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [configured, setConfigured] = useState(true);\n  const [angelBusy, setAngelBusy] = useState(false);\n  const [angelMessage, setAngelMessage] = useState("");\n  const [angelProfile, setAngelProfile] = useState<Record<string, unknown> | null>(null);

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
      if (view === "signup") {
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

  async function connectAngelOne() {\n    setAngelBusy(true);\n    setAngelMessage("");\n    try {\n      const { data, error } = await getSupabase().auth.getSession();\n      if (error || !data.session?.access_token) throw new Error("Please sign in again before connecting Angel One.");\n      const response = await fetch("/api/angel-one/connect", {\n        method: "POST",\n        headers: { Authorization: `Bearer ${data.session.access_token}` },\n      });\n      const result = await response.json();\n      if (!response.ok) throw new Error(result.error || "Angel One connection failed.");\n      setAngelProfile(result.profile ?? {});\n      setAngelMessage(result.message || "Angel One connected.");\n    } catch (error) {\n      setAngelMessage(error instanceof Error ? error.message : "Angel One connection failed.");\n      setAngelProfile(null);\n    } finally {\n      setAngelBusy(false);\n    }\n  }\n\n  async function signOut() {
    setBusy(true);
    try {
      const { error } = await getSupabase().auth.signOut();
      if (error) throw error;
      setUser(null);
      setMessage("You have signed out.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">B</span><span>BharatTrader <b>AI</b></span></div>
        <span className="mode">PAPER TRADING ONLY · LIVE ORDERS DISABLED</span>
      </header>

      {!user ? (
        <section className="auth-wrap">
          <div className="auth-copy">
            <p className="eyebrow">INDIAN MARKET INTELLIGENCE</p>
            <h1>Research with data.<br /><em>Trade in simulation.</em></h1>
            <p className="intro">A research workspace for Indian equities, indices, derivatives and long CE / PE options — with transparent risk checks and evidence-led machine learning.</p>
            <div className="trust-list"><span>✓ No live order placement</span><span>✓ Paper-trading first</span><span>✓ Your account, your workspace</span></div>
          </div>
          <form className="auth-card" onSubmit={submit}>
            <div className="auth-tabs">
              <button type="button" className={view === "login" ? "tab active" : "tab"} onClick={() => { setView("login"); setMessage(""); }}>Log in</button>
              <button type="button" className={view === "signup" ? "tab active" : "tab"} onClick={() => { setView("signup"); setMessage(""); }}>Create account</button>
            </div>
            <h2>{view === "login" ? "Welcome back" : "Create your account"}</h2>
            <p className="form-hint">Use your email and a password of at least 8 characters.</p>
            <label htmlFor="email">Email address</label>
            <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            <label htmlFor="password">Password</label>
            <input id="password" type="password" autoComplete={view === "login" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" />
            <button className="submit-btn" type="submit" disabled={busy || !configured}>{busy ? "Please wait…" : view === "login" ? "Log in securely" : "Create account"}</button>
            {message && <p className="notice" role="status">{message}</p>}
            {!configured && <p className="notice error">Authentication setup is incomplete. Check the deployment environment variables.</p>}
            <p className="small-print">Never share your password or broker credentials. Market analysis is informational, not a promise of returns.</p>
          </form>
        </section>
      ) : (
        <section className="workspace">
          <div className="workspace-head">
            <div><p className="eyebrow">YOUR RESEARCH WORKSPACE</p><h1>Market intelligence<br /><em>built for discipline.</em></h1><p className="intro">Signed in as {user.email}. Your market watch is connected to a read-only public data source.</p></div>
            <button className="signout-btn" onClick={signOut} disabled={busy}>{busy ? "Please wait…" : "Sign out"}</button>
          </div>
          <nav className="nav-strip" aria-label="Main navigation"><span className="nav-active">Overview</span><span>Markets</span><span>Options</span><span>ML lab</span><span>Paper portfolio</span><span>Risk</span></nav>
          <div className="workspace-banner"><strong>Simulation mode is active</strong><span>No real orders are sent. ML signals remain disabled until market data quality and out-of-sample validation are verified.</span></div>
          <section className="module" aria-label="Angel One connection">\n            <div className="module-head"><span className="number">BROKER</span><span className="status">{angelProfile ? "Authenticated · Read only" : "Not connected"}</span></div>\n            <h2>Angel One connection</h2>\n            <p>Verify your broker account securely. API key, PIN and TOTP remain on the server; no orders are placed.</p>\n            <button className="submit-btn" type="button" onClick={connectAngelOne} disabled={angelBusy}>{angelBusy ? "Verifying account…" : angelProfile ? "Verify again" : "Connect Angel One"}</button>\n            {angelMessage && <p className="notice" role="status">{angelMessage}</p>}\n            {angelProfile && <p className="small-print">{typeof angelProfile.name === "string" ? `Account: ${angelProfile.name}` : "Broker profile verified."}</p>}\n          </section>\n          <InstrumentExplorer />
          <MarketWatch />
          <div className="grid">
            {modules.map(([number, title, description, status]) => (
              <article className="module" key={number}>
                <div className="module-head"><span className="number">{number}</span><span className="status">{status}</span></div>
                <h2>{title}</h2><p>{description}</p>
              </article>
            ))}
          </div>
          {message && <p className="notice">{message}</p>}
        </section>
      )}
      <footer><span>BHARATTRADER AI · RESEARCH & PAPER TRADING</span><span>Risk first · No live orders</span></footer>
    </main>
  );
}
