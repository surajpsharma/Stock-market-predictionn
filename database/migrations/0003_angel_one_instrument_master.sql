-- Extend the shared instrument catalog with Angel One contract identifiers.
alter table public.instruments
  add column if not exists symbol_token text,
  add column if not exists tick_size numeric,
  add column if not exists source text not null default 'manual',
  add column if not exists is_active boolean not null default true,
  add column if not exists instrument_master_updated_at timestamptz;

create unique index if not exists instruments_exchange_symbol_token_uidx
  on public.instruments (exchange, symbol_token)
  where symbol_token is not null;

create index if not exists instruments_active_exchange_symbol_idx
  on public.instruments (exchange, symbol)
  where is_active = true;

-- Historical candles are idempotent by instrument, interval and exchange timestamp.
create unique index if not exists market_candles_instrument_interval_time_uidx
  on public.market_candles (instrument_id, interval, candle_time);
