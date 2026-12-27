# BharatTrader AI

An India-focused market research and machine-learning platform for equities, indices, derivatives and options, with real market data and paper-only execution.

## Safety and scope

- Indian market instruments: NSE/BSE equities and ETFs, index products, eligible stock options, futures, commodities and currency derivatives, subject to Angel One data permissions and instrument availability.
- Options approach: long CE/PE only in the initial release. No short-option strategies.
- Trading styles: intraday, delivery, swing and positional.
- Execution: simulated paper trading only. The application does not place live broker orders.
- Broker integration: Angel One SmartAPI for market data. Credentials remain backend-only.
- No prediction is a guarantee or a recommendation to buy or sell.

## Architecture

- `apps/web`: Next.js dashboard (deferred to the UI milestone).
- `services/api`: FastAPI application and market-data API.
- `src/bharattrader`: reusable domain, data, features, ML, risk and simulation modules.
- `database`: versioned PostgreSQL schema and RLS policies.
- `tests`: unit and integration tests.
- `docs`: architecture, roadmap and model-validation notes.

## Development status

Phase 1 starts with repository foundation, a safe FastAPI health endpoint, configuration validation and test automation. Angel One connectivity is not enabled until rotated credentials are configured in a private backend environment. No secrets or real trading credentials belong in Git.

## Local setup

Python 3.11+ is recommended.

```bash
python -m venv .venv
# Windows PowerShell:
.venv\\Scripts\\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate
pip install -e ".[dev]"
uvicorn bharattrader.api.main:app --reload
pytest
```

Copy `.env.example` to `.env` and set only non-production development credentials. Never commit `.env`.

## Model validation principles

Models will use chronological train/validation/test splits and walk-forward evaluation. Features must be computed using only information available at prediction time. Backtests include transaction costs, slippage, expiry and liquidity constraints. Baselines must be measured before introducing more complex models. No random shuffling of time-series observations.

## Roadmap

1. Foundation: FastAPI, configuration, logging, CI and database baseline.
2. Data: instrument master, Angel One market data, historical candles and quote normalization.
3. Research: indicators, news/event tagging and fundamentals.
4. Signals and risk: scanner, long-option CE/PE analysis, entry/exit planning and sizing.
5. ML: leakage-safe datasets, baseline models, walk-forward evaluation and model registry.
6. Paper engine: realistic simulated fills, charges, positions and journal.
7. Dashboard and deployment: Next.js UI, observability and production hardening.

## Disclaimer

For research and education. Market data availability, API limits, broker terms and Indian exchange/regulatory requirements must be verified before use. The initial system is paper-only and must not be used to route live orders.
