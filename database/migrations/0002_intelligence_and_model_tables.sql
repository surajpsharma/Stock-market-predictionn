create table if not exists public.option_chain_snapshots (
  id bigint generated always as identity primary key,
  underlying_symbol text not null,
  exchange text not null,
  expiry_date date not null,
  instrument_id uuid references public.instruments(id) on delete cascade,
  strike_price numeric(18,4) not null,
  option_type text not null check (option_type in ('CE','PE')),
  ltp numeric(18,6),
  bid_price numeric(18,6),
  ask_price numeric(18,6),
  volume bigint,
  open_interest bigint,
  implied_volatility numeric(12,6),
  delta numeric(12,8),
  gamma numeric(12,8),
  theta numeric(12,8),
  vega numeric(12,8),
  observed_at timestamptz not null,
  source text not null default 'angel_one'
);
create index if not exists option_chain_lookup_idx
  on public.option_chain_snapshots(underlying_symbol, expiry_date, observed_at desc);

create table if not exists public.news_articles (
  id uuid primary key default gen_random_uuid(),
  source_name text not null,
  source_url text not null unique,
  headline text not null,
  summary text,
  published_at timestamptz,
  fetched_at timestamptz not null default now(),
  language text,
  raw_metadata jsonb not null default '{}'::jsonb
);
create table if not exists public.news_instrument_mapping (
  id bigint generated always as identity primary key,
  article_id uuid not null references public.news_articles(id) on delete cascade,
  instrument_id uuid not null references public.instruments(id) on delete cascade,
  relevance_score numeric(8,7),
  sentiment_label text check (sentiment_label in ('positive','negative','neutral','mixed')),
  sentiment_score numeric(8,7),
  unique(article_id, instrument_id)
);

create table if not exists public.technical_indicators (
  id bigint generated always as identity primary key,
  instrument_id uuid not null references public.instruments(id) on delete cascade,
  interval text not null,
  candle_time timestamptz not null,
  rsi_14 numeric(12,6),
  macd numeric(18,8),
  macd_signal numeric(18,8),
  ema_10 numeric(18,8),
  ema_20 numeric(18,8),
  atr_14 numeric(18,8),
  vwap numeric(18,8),
  created_at timestamptz not null default now(),
  unique(instrument_id, interval, candle_time)
);

create table if not exists public.model_versions (
  id uuid primary key default gen_random_uuid(),
  model_name text not null,
  model_version text not null,
  algorithm text not null,
  training_start timestamptz,
  training_end timestamptz,
  feature_schema jsonb not null default '[]'::jsonb,
  artifact_uri text,
  metrics jsonb not null default '{}'::jsonb,
  status text not null default 'experimental'
    check (status in ('experimental','validated','retired')),
  created_at timestamptz not null default now(),
  unique(model_name, model_version)
);
create table if not exists public.model_evaluations (
  id uuid primary key default gen_random_uuid(),
  model_version_id uuid not null references public.model_versions(id) on delete cascade,
  evaluation_start timestamptz not null,
  evaluation_end timestamptz not null,
  sample_count integer not null check (sample_count >= 0),
  accuracy numeric(10,8),
  balanced_accuracy numeric(10,8),
  precision_score numeric(10,8),
  recall_score numeric(10,8),
  brier_score numeric(10,8),
  max_drawdown numeric(12,8),
  transaction_cost_assumption numeric(18,8),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (evaluation_end >= evaluation_start)
);

create table if not exists public.risk_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  max_daily_loss_inr numeric(18,2),
  max_risk_per_trade_inr numeric(18,2),
  max_open_positions integer,
  max_premium_exposure_inr numeric(18,2),
  allow_option_buying boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  instrument_id uuid references public.instruments(id) on delete cascade,
  alert_type text not null,
  condition jsonb not null default '{}'::jsonb,
  message text not null,
  is_active boolean not null default true,
  triggered_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.option_chain_snapshots enable row level security;
alter table public.news_articles enable row level security;
alter table public.news_instrument_mapping enable row level security;
alter table public.technical_indicators enable row level security;
alter table public.model_versions enable row level security;
alter table public.model_evaluations enable row level security;
alter table public.risk_rules enable row level security;
alter table public.alerts enable row level security;

create policy "option snapshots readable by authenticated"
  on public.option_chain_snapshots for select to authenticated using (true);
create policy "news readable by authenticated"
  on public.news_articles for select to authenticated using (true);
create policy "news mappings readable by authenticated"
  on public.news_instrument_mapping for select to authenticated using (true);
create policy "indicators readable by authenticated"
  on public.technical_indicators for select to authenticated using (true);
create policy "model versions readable by authenticated"
  on public.model_versions for select to authenticated using (true);
create policy "model evaluations readable by authenticated"
  on public.model_evaluations for select to authenticated using (true);
create policy "users manage own risk rules"
  on public.risk_rules for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "users manage own alerts"
  on public.alerts for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select on public.option_chain_snapshots, public.news_articles,
  public.news_instrument_mapping, public.technical_indicators,
  public.model_versions, public.model_evaluations to authenticated;
grant select, insert, update, delete on public.risk_rules, public.alerts to authenticated;
