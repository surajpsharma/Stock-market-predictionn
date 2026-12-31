"use client";

import { FormEvent, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import AnalyzePanel from "./analyze-panel";
import MlPanel from "./ml/ml-panel";
import ResearchNews from "./research-news";
import Alerts from "./trader/alerts";
import { db, errorText } from "./trader/data";
import TradeDesk from "./trader/desk";
import { marketOpen } from "./trader/engine";
import LiveChart from "./trader/live";
import Monitor from "./trader/monitor";
import Portfolio from "./trader/portfolio";
import Scanner from "./trader/scanner";

const PAGES = {
  home: { label: "Home", icon: "⌂", title: "Home", help: "" },
  live: { label: "Live chart", icon: "⌁", title: "Live chart", help: "Chalti candle par entry, stop-loss, target aur exit." },
  analyze: { label: "Signals", icon: "◎", title: "Signals", help: "Kai stocks ek saath check karein: intraday, delivery ya F&O." },
  scanner: { label: "Stock dhundo", icon: "⌕", title: "Stock dhundo", help: "Jin stocks me abhi koi setup bana hai." },
  trade: { label: "Trade plan", icon: "✎", title: "Trade plan", help: "Ek stock ka pura plan, phir paper order." },
  paper: { label: "Portfolio", icon: "▤", title: "Paper portfolio", help: "Aapke nakli paise wale trades." },
  alerts: { label: "Alerts", icon: "♪", title: "Alerts", help: "Bhav ya time par yaad dilaye." },
  ml: { label: "ML andaza", icon: "✧", title: "ML andaza", help: "Model ka andaza, aur wo kitna sahi raha." },
  research: { label: "News", icon: "✉", title: "News aur filings", help: "Headlines aur NSE ki official filings." },
  more: { label: "Aur", icon: "☰", title: "Aur tools", help: "" },
  account: { label: "Account", icon: "☺", title: "Account", help: "" },
} as const;
type View = keyof typeof PAGES;

const SIDEBAR: View[] = ["home", "live", "analyze", "scanner", "trade", "paper", "alerts", "ml", "research", "account"];
const TABS: View[] = ["home", "live", "trade", "paper", "more"];
const TOOLS: View[] = ["live", "analyze", "scanner", "trade", "paper", "alerts", "ml", "research"];
const MORE: View[] = ["analyze", "scanner", "alerts", "ml", "research", "account"];

const viewFromHash = (): View => {
  const name = window.location.hash.slice(1);
  return name in PAGES ? (name as View) : "home";
};

function ToolList({ views, open }: { views: View[]; open: (view: View) => void }) {
  return (
    <ul className="tool-list">
      {views.map((id) => <li key={id}>
        <button type="button" onClick={() => open(id)}>
          <span className="tool-icon" aria-hidden="true">{PAGES[id].icon}</span>
          <span><strong>{PAGES[id].title}</strong><small>{PAGES[id].help || "Email, Angel One aur log out"}</small></span>
          <span aria-hidden="true">›</span>
        </button>
      </li>)}
    </ul>
  );
}

export default function Home() {
  const [authView, setAuthView] = useState<"login" | "signup">("login");
  const [view, setView] = useState<View>("home");
  const [picked, setPicked] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [angel, setAngel] = useState<{ busy: boolean; connected: boolean; message: string }>({ busy: false, connected: false, message: "" });

  useEffect(() => {
    const sync = () => { setView(viewFromHash()); setAngel((current) => ({ ...current, message: "" })); window.scrollTo(0, 0); };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      setMessage("Login abhi set up nahi hai. Deployment ke environment variables check karein.");
      setReady(true);
      return;
    }
    db().auth.getSession().then(({ data }) => { setUser(data.session?.user ?? null); setReady(true); });
    const { data: listener } = db().auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => listener.subscription.unsubscribe();
  }, []);

  const open = (next: View) => { window.location.hash = next; };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setMessage("");
    try {
      const credentials = { email: email.trim(), password };
      const { data, error } = authView === "signup" ? await db().auth.signUp(credentials) : await db().auth.signInWithPassword(credentials);
      if (error) throw error;
      if (!data.session) setMessage("Account ban gaya. Apni email me confirm link dekhein.");
      setPassword("");
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function connectAngelOne() {
    setAngel((a) => ({ ...a, busy: true, message: "" }));
    try {
      const { data } = await db().auth.getSession();
      if (!data.session) throw new Error("Dobara sign in karein.");
      const response = await fetch("/api/angel-one/connect", { method: "POST", headers: { Authorization: `Bearer ${data.session.access_token}` } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Angel One connect nahi hua.");
      setAngel({ busy: false, connected: true, message: "Angel One jud gaya. Sirf data padhta hai, order nahi lagata." });
    } catch (reason) {
      setAngel({ busy: false, connected: false, message: errorText(reason) });
    }
  }

  async function signOut() {
    setBusy(true); setMessage("");
    try {
      const { data } = await db().auth.getSession();
      if (data.session) {
        await fetch("/api/angel-one/connect", { method: "DELETE", headers: { Authorization: `Bearer ${data.session.access_token}` } }).catch(() => undefined);
      }
      const { error } = await db().auth.signOut();
      if (error) throw error;
      setAngel({ busy: false, connected: false, message: "" });
      open("home");
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  const brand = <div className="brand"><span className="brand-mark" aria-hidden="true">B</span>BharatTrader</div>;

  if (!ready) return <main className="auth-page">{brand}</main>;

  if (!user) {
    return (
      <main className="auth-page">
        {brand}
        <h1>Stock ko samjhein, pehle nakli paise se trade karein.</h1>
        <form className="card auth-card" onSubmit={submit}>
          <div className="segmented">
            <button type="button" className={authView === "login" ? "active" : ""} onClick={() => { setAuthView("login"); setMessage(""); }}>Log in</button>
            <button type="button" className={authView === "signup" ? "active" : ""} onClick={() => { setAuthView("signup"); setMessage(""); }}>Naya account</button>
          </div>
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="aap@gmail.com" />
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete={authView === "login" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Kam se kam 8 akshar" />
          <button className="submit-btn" type="submit" disabled={busy}>{busy ? "Ruko…" : authView === "login" ? "Log in karein" : "Account banayein"}</button>
          {message && <p className="notice" role="status">{message}</p>}
        </form>
        <p className="muted">Koi real order nahi lagta. Kisi munafe ki guarantee nahi.</p>
      </main>
    );
  }

  const name = user.email?.split("@")[0] ?? "";
  const page = PAGES[view];
  const tab = TABS.includes(view) ? view : "more";
  const connectButton = <button type="button" className="outline-btn" onClick={() => void connectAngelOne()} disabled={angel.busy}>{angel.busy ? "Jud raha hai…" : angel.connected ? "Dobara connect karein" : "Connect Angel One"}</button>;

  return (
    <div className="shell">
      <aside className="sidebar">
        {brand}
        <nav>{SIDEBAR.map((id) => <button key={id} type="button" className={view === id ? "side-link active" : "side-link"} onClick={() => open(id)}>
          <span aria-hidden="true">{PAGES[id].icon}</span>{PAGES[id].label}</button>)}</nav>
      </aside>

      <header className="topbar">
        {brand}
        <span className="paper-chip">Nakli paisa</span>
        <button type="button" className="avatar" aria-label="Account" onClick={() => open("account")}>{name.charAt(0).toUpperCase()}</button>
      </header>

      <main className="content">
        <div className="page-heading"><h1>{view === "home" ? `Namaste, ${name}` : page.title}</h1>{page.help && <p>{page.help}</p>}</div>
        {angel.message && <p className="notice" role="status">{angel.message}</p>}
        <Monitor />
        {!angel.connected && (["live", "scanner", "trade", "paper", "alerts", "ml"] as View[]).includes(view) && <div className="connect-bar">
          <span>Live data ke liye pehle Angel One jodein.</span>{connectButton}
        </div>}

        {view === "home" && <>
          <section className="card status-card">
            <div><span className={marketOpen() ? "dot on" : "dot"} />{marketOpen() ? "Market khula hai" : "Market band hai"}<small>NSE, Mon–Fri, 9:15 se 3:30</small></div>
            <div><span className={angel.connected ? "dot on" : "dot"} />{angel.connected ? "Angel One juda hai" : "Angel One abhi nahi joda"}<small>Live bhav ke liye zaroori</small></div>
            {!angel.connected && connectButton}
          </section>
          <h2>Aap kya karna chahte hain?</h2>
          <ToolList views={TOOLS} open={open} />
        </>}

        {view === "more" && <ToolList views={MORE} open={open} />}

        {view === "account" && <>
          <section className="card profile">
            <span className="avatar large" aria-hidden="true">{name.charAt(0).toUpperCase()}</span>
            <div><strong>{name}</strong><span className="user-email">{user.email}</span></div>
          </section>
          <section className="card">
            <h2>Angel One</h2>
            <p className="muted">{angel.connected ? "Juda hua hai, sirf data padhne ke liye." : "Live bhav aur candle ke liye connect karein."}</p>
            {connectButton}
          </section>
          <section className="card">
            <h2>Safety</h2>
            <p className="muted">Ye website sirf nakli (paper) trading karti hai. Aapke broker me koi order nahi jata. Trade ki limits Trade plan page par badal sakte hain.</p>
          </section>
          {message && <p className="notice error" role="alert">{message}</p>}
          <button type="button" className="danger-btn" onClick={() => void signOut()} disabled={busy}>{busy ? "Ruko…" : "Log out"}</button>
        </>}

        {view === "live" && <LiveChart />}
        {view === "analyze" && <AnalyzePanel onConnect={() => void connectAngelOne()} />}
        {view === "scanner" && <Scanner onPick={(symbol) => { setPicked(symbol); open("trade"); }} />}
        {view === "trade" && <TradeDesk key={picked} initialSymbol={picked} />}
        {view === "paper" && <Portfolio />}
        {view === "alerts" && <Alerts />}
        {view === "ml" && <MlPanel />}
        {view === "research" && <ResearchNews />}
        <p className="footnote">Signal rules se bante hain. Munafe ki guarantee nahi.</p>
      </main>

      <nav className="tabbar">{TABS.map((id) => <button key={id} type="button" className={tab === id ? "active" : ""} onClick={() => open(id)}>
        <span aria-hidden="true">{PAGES[id].icon}</span>{PAGES[id].label}</button>)}</nav>
    </div>
  );
}
