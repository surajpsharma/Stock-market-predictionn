"use client";

import { FormEvent, useEffect, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import MarketWatch from "./market-watch";
import MarketScanner from "./market-scanner";
import InstrumentExplorer from "./instrument-explorer";
import AngelOneMarketData from "./angel-one-market-data";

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
  ["01", "Market scanner", "Searchable Angel One contract scanner with read-only quote snapshots", "Read-only scan"],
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
      setAngelMessage(result.message || "Angel One connected.");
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
          <section className="module" aria-label="Angel One connection">
            <div className="module-head"><span className="number">BROKER</span><span className="status">{angelProfile ? "Authenticated · Read only" : "Not connected"}</span></div>
            <h2>Angel One connection</h2>
            <p>Verify your broker account securely. API key, PIN and TOTP remain on the server; no orders are placed.</p>
            <button className="submit-btn" type="button" onClick={connectAngelOne} disabled={angelBusy}>{angelBusy ? "Verifying account…" : angelProfile ? "Verify again" : "Connect Angel One"}</button>
            {angelMessage && <p className="notice" role="status">{angelMessage}</p>}
            {angelProfile && <p className="small-print">{typeof angelProfile.name === "string" ? `Account: ${angelProfile.name}` : "Broker profile verified."}</p>}
          </section>
          <InstrumentExplorer />
          <MarketWatch />
          <MarketScanner />
          <AngelOneMarketData />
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
