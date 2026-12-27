-- PostgREST upsert requires a non-partial unique conflict target.
drop index if exists public.instruments_exchange_symbol_token_uidx;
create unique index if not exists instruments_exchange_symbol_token_uidx
  on public.instruments (exchange, symbol_token);
