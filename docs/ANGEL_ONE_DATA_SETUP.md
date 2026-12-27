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
