-- Cloud-backed, user-scoped paper portfolio storage.
-- All rows are protected by authenticated-user ownership policies; no broker orders are involved.

create table if not exists public.paper_portfolio_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  virtual_capital numeric(18,2) not null default 100000 check (virtual_capital > 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.paper_portfolio_trades (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null check (length(symbol) between 1 and 40),
  exchange text not null default 'NSE',
  segment text not null default 'equity',
  symbol_token text,
  quantity integer not null check (quantity > 0),
  entry_price numeric(18,4) not null check (entry_price > 0),
  stop_loss numeric(18,4) not null check (stop_loss > 0 and stop_loss < entry_price),
  target_price numeric(18,4) not null check (target_price > entry_price),
  mark_price numeric(18,4) not null check (mark_price > 0),
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null,
  closed_at timestamptz,
  exit_price numeric(18,4) check (exit_price is null or exit_price > 0),
  last_quote_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint paper_portfolio_closed_trade_check
    check (status = 'open' or (closed_at is not null and exit_price is not null))
);

create index if not exists paper_portfolio_trades_user_opened_idx
  on public.paper_portfolio_trades (user_id, opened_at desc);

alter table public.paper_portfolio_settings enable row level security;
alter table public.paper_portfolio_trades enable row level security;

grant select, insert, update, delete on public.paper_portfolio_settings to authenticated;
grant select, insert, update, delete on public.paper_portfolio_trades to authenticated;

drop policy if exists "Users manage own paper portfolio settings" on public.paper_portfolio_settings;
create policy "Users manage own paper portfolio settings"
  on public.paper_portfolio_settings
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage own paper portfolio trades" on public.paper_portfolio_trades;
create policy "Users manage own paper portfolio trades"
  on public.paper_portfolio_trades
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);