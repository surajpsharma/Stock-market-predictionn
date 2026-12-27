# BharatTrader AI architecture

## Product boundaries

The platform provides research, forecasts and paper simulation. It does not submit live orders. Initial options support is long CE/PE only. Short options and live execution are out of scope.

## Services

- Web client: Next.js dashboard, deployed separately from the Python API.
- API: FastAPI for authenticated application endpoints.
- Market data: Angel One SmartAPI adapter behind a provider interface.
- Domain engine: instruments, normalized candles/quotes, options contracts, indicators, signals, risk and paper fills.
- ML pipeline: dataset validation, point-in-time features, chronological training, walk-forward evaluation and model registry.
- Persistence: Supabase PostgreSQL with RLS on all user-owned tables.

## Data flow

1. Refresh instrument master and validate exchange tokens and lot sizes.
2. Fetch historical candles and stream quotes through a rate-limited broker adapter.
3. Normalize and persist market observations with exchange timestamps.
4. Build point-in-time features; attach news only after publication timestamps.
5. Generate baseline signals and ML probabilities for defined horizons.
6. Apply deterministic risk checks and lot-size constraints.
7. Send eligible proposals to the paper simulator only.
8. Persist simulated fills, fees, positions and evaluation outcomes.

## ML integrity

- Use chronological splits and walk-forward evaluation; never randomly shuffle time series.
- Avoid look-ahead and survivorship bias.
- Compare against simple baselines.
- Calibrate probabilities and report sample size, coverage, drawdown and cost-adjusted metrics.
- Track model/data versions and prediction timestamps.
- Do not publish accuracy claims until independently reproduced.

## Deployment boundary

Vercel hosts the web application. Long-running Python workers, WebSocket ingestion and model training require a separate persistent worker/API host. Supabase stores application state and audit records. Secrets are stored only in backend deployment secret stores.
