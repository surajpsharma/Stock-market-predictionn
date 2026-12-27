create table if not exists public.instruments (
  id uuid primary key default gen_random_uuid(),
  exchange text not null,
  segment text not null,
  symbol text not null,
  trading_symbol text not null,
  instrument_token text,
  instrument_type text not null check (instrument_type in ('equity','etf','index','future','option','commodity','currency')),
  underlying_symbol text,
  expiry_date date,
  strike_price numeric(18,4),
  option_type text check (option_type in ('CE','PE') or option_type is null),
  lot_size integer check (lot_size is null or lot_size > 0),
  tick_size numeric(12,6),
  is_active boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(exchange, trading_symbol)
);

create table if not exists public.market_candles (
  id bigint generated always as identity primary key,
  instrument_id uuid not null references public.instruments(id) on delete cascade,
  interval text not null,
  candle_time timestamptz not null,
  open numeric(18,6) not null,
  high numeric(18,6) not null,
  low numeric(18,6) not null,
  close numeric(18,6) not null,
  volume bigint not null default 0,
  open_interest bigint,
  source text not null default 'angel_one',
  created_at timestamptz not null default now(),
  unique(instrument_id, interval, candle_time),
  check (high >= low and high >= open and high >= close and low <= open and low <= close)
);

create index if not exists market_candles_lookup_idx
  on public.market_candles(instrument_id, interval, candle_time desc);

create table if not exists public.watchlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.watchlist_items (
  id uuid primary key default gen_random_uuid(),
  watchlist_id uuid not null references public.watchlists(id) on delete cascade,
  instrument_id uuid not null references public.instruments(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(watchlist_id, instrument_id)
);

create table if not exists public.ml_predictions (
  id uuid primary key default gen_random_uuid(),
  instrument_id uuid not null references public.instruments(id) on delete cascade,
  model_name text not null,
  model_version text not null,
  horizon text not null,
  predicted_class text not null,
  probability_up numeric(8,7),
  probability_down numeric(8,7),
  probability_sideways numeric(8,7),
  feature_timestamp timestamptz not null,
  predicted_at timestamptz not null default now(),
  evaluated_at timestamptz,
  actual_outcome text,
  metrics jsonb not null default '{}'::jsonb,
  check (probability_up is null or probability_up between 0 and 1),
  check (probability_down is null or probability_down between 0 and 1),
  check (probability_sideways is null or probability_sideways between 0 and 1)
);

create table if not exists public.trade_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  instrument_id uuid not null references public.instruments(id),
  direction text not null check (direction in ('long','flat')),
  trading_style text not null check (trading_style in ('intraday','delivery','swing','positional')),
  entry_min numeric(18,6),
  entry_max numeric(18,6),
  stop_loss numeric(18,6),
  targets jsonb not null default '[]'::jsonb,
  rationale jsonb not null default '{}'::jsonb,
  status text not null default 'proposed' check (status in ('proposed','approved_for_paper','rejected','expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

create table if not exists public.paper_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trade_plan_id uuid references public.trade_plans(id) on delete set null,
  instrument_id uuid not null references public.instruments(id),
  side text not null check (side = 'buy'),
  order_type text not null check (order_type in ('market','limit')),
  quantity integer not null check (quantity > 0),
  limit_price numeric(18,6),
  filled_quantity integer not null default 0 check (filled_quantity >= 0),
  average_fill_price numeric(18,6),
  status text not null default 'pending' check (status in ('pending','partially_filled','filled','cancelled','rejected')),
  simulated_charges numeric(18,6) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.paper_positions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  instrument_id uuid not null references public.instruments(id),
  quantity integer not null check (quantity >= 0),
  average_entry_price numeric(18,6) not null,
  realized_pnl numeric(18,6) not null default 0,
  updated_at timestamptz not null default now(),
  unique(user_id, instrument_id)
);

create table if not exists public.paper_trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  instrument_id uuid not null references public.instruments(id),
  opened_at timestamptz not null,
  closed_at timestamptz,
  entry_price numeric(18,6) not null,
  exit_price numeric(18,6),
  quantity integer not null check (quantity > 0),
  gross_pnl numeric(18,6),
  charges numeric(18,6) not null default 0,
  net_pnl numeric(18,6),
  status text not null default 'open' check (status in ('open','closed'))
);

alter table public.instruments enable row level security;
alter table public.market_candles enable row level security;
alter table public.watchlists enable row level security;
alter table public.watchlist_items enable row level security;
alter table public.ml_predictions enable row level security;
alter table public.trade_plans enable row level security;
alter table public.paper_orders enable row level security;
alter table public.paper_positions enable row level security;
alter table public.paper_trades enable row level security;

create policy "instruments readable by everyone"
  on public.instruments for select to anon, authenticated using (true);
create policy "candles readable by authenticated users"
  on public.market_candles for select to authenticated using (true);

create policy "users manage own watchlists"
  on public.watchlists for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "users manage own watchlist items"
  on public.watchlist_items for all to authenticated
  using (exists (select 1 from public.watchlists w where w.id = watchlist_id and w.user_id = (select auth.uid())))
  with check (exists (select 1 from public.watchlists w where w.id = watchlist_id and w.user_id = (select auth.uid())));

create policy "predictions readable by authenticated users"
  on public.ml_predictions for select to authenticated using (true);

create policy "users manage own trade plans"
  on public.trade_plans for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "users manage own paper orders"
  on public.paper_orders for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "users manage own paper positions"
  on public.paper_positions for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "users manage own paper trades"
  on public.paper_trades for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select on public.instruments to anon, authenticated;
grant select on public.market_candles, public.ml_predictions to authenticated;
grant select, insert, update, delete on public.watchlists, public.watchlist_items,
  public.trade_plans, public.paper_orders, public.paper_positions, public.paper_trades to authenticated;
