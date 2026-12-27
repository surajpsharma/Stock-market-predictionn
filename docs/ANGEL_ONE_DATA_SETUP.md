# Angel One instrument master sync

BharatTrader AI can import Angel One's public daily instrument master without a broker login. The importer validates the payload and normalizes Angel One exchange aliases, contract expiry, option type, lot size and paise-based tick/strike values.

## Enable the scheduled Supabase sync

1. Open the GitHub repository Settings.
2. Go to Secrets and variables -> Actions -> New repository secret.
3. Add `SUPABASE_URL` using the Supabase project URL.
4. Add `SUPABASE_SERVICE_ROLE_KEY` using the project's service-role key.
5. Never commit either value, put it in frontend environment variables, or paste it into chat.
6. Open Actions -> Sync Angel One instrument master -> Run workflow.

The workflow is scheduled for 02:30 UTC (08:00 IST) Monday to Saturday. It exits safely without writing if the required GitHub secrets have not been configured.

## Local dry run

Install the project, set no Supabase secrets, then run:

```bash
pip install -e .
python scripts/sync_angel_one_instruments.py --dry-run
```

A dry run downloads and validates the public instrument master but does not write to Supabase.

## Scope and safety

- The instrument master is a daily reference file, not live prices.
- Historical candles and live quotes are separate ingestion tasks.
- The importer only upserts the public instrument catalog.
- No broker authentication or live order placement is performed.
- The service-role key is server-side only and bypasses row-level security; keep it in GitHub Actions secrets or a trusted backend secret store.

## Historical candle client

The read-only historical client is implemented in `bharattrader.data.historical`. It calls Angel One's documented `getCandleData` endpoint and validates the returned OHLCV rows before they can be stored or used for ML.

- Supported documented exchanges: NSE, NFO, BSE, BFO and MCX. CDS is not enabled in this adapter until the current endpoint documentation confirms its exchange code.
- Supported intervals: 1, 3, 5, 10, 15 and 30 minutes; 1 hour; 1 day.
- Request windows are capped by Angel One's published interval-specific maximum days.
- The client uses conservative 1.8-second pacing to stay within the published 2 requests/second, 40/minute and 2,000/hour historical API limits.
- It requires a valid, short-lived JWT session token and client identity headers supplied securely by the backend. It does not perform login or place orders.
- Keep one long-lived client per API account; multiple independent workers need a shared rate limiter to avoid exceeding account-level quotas.

No historical candles are imported until a valid Angel One session is configured. The app remains paper-only.
