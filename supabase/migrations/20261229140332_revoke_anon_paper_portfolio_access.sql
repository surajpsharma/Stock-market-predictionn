-- Least-privilege hardening: public/anon requests must not access private paper portfolio tables.
revoke all on table public.paper_portfolio_settings from anon;
revoke all on table public.paper_portfolio_trades from anon;