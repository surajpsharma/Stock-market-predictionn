from __future__ import annotations

import argparse
import os
from datetime import datetime, timezone
from typing import Any

import httpx

from bharattrader.data.angel_one import (
    download_instrument_master,
    instrument_to_supabase_row,
)

BATCH_SIZE = 500


def build_rows(instruments: tuple[Any, ...], *, updated_at: datetime) -> list[dict[str, Any]]:
    return [
        instrument_to_supabase_row(instrument, updated_at=updated_at)
        for instrument in instruments
    ]


def upsert_instrument_rows(
    rows: list[dict[str, Any]],
    *,
    supabase_url: str,
    service_role_key: str,
    batch_size: int = BATCH_SIZE,
) -> int:
    if not supabase_url.startswith("https://"):
        raise ValueError("SUPABASE_URL must be an HTTPS URL")
    if not service_role_key.strip():
        raise ValueError("SUPABASE_SERVICE_ROLE_KEY is required")
    if not 1 <= batch_size <= 1000:
        raise ValueError("batch_size must be between 1 and 1000")

    endpoint = f"{supabase_url.rstrip('/')}/rest/v1/instruments"
    headers = {
        "apikey": service_role_key,
        "Authorization": f"Bearer {service_role_key}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates,return=minimal",
    }
    written = 0
    with httpx.Client(timeout=45.0) as client:
        for offset in range(0, len(rows), batch_size):
            batch = rows[offset : offset + batch_size]
            response = client.post(
                endpoint,
                params={"on_conflict": "exchange,symbol_token"},
                headers=headers,
                json=batch,
            )
            response.raise_for_status()
            written += len(batch)
    return written


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Import Angel One's public instrument master into Supabase."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Download and validate the master without writing to Supabase.",
    )
    args = parser.parse_args()

    result = download_instrument_master()
    updated_at = datetime.now(timezone.utc)
    rows = build_rows(result.instruments, updated_at=updated_at)
    print(
        f"Validated {len(rows)} instruments; skipped {result.skipped_rows} "
        f"malformed and {result.unsupported_exchange_rows} unsupported rows."
    )
    if args.dry_run:
        print("Dry run complete; Supabase was not modified.")
        return 0

    url = os.environ.get("SUPABASE_URL", "")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    count = upsert_instrument_rows(
        rows, supabase_url=url, service_role_key=service_key
    )
    print(f"Upserted {count} instrument rows into Supabase.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
