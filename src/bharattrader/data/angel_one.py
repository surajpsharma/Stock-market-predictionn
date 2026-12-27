from __future__ import annotations

import json
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any

import httpx


INSTRUMENT_MASTER_URL = "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json"
MAX_INSTRUMENT_MASTER_BYTES = 80 * 1024 * 1024
EXCHANGE_ALIASES = {
    "NSE": "NSE", "NSE_CM": "NSE",
    "BSE": "BSE", "BSE_CM": "BSE",
    "NFO": "NFO", "NSE_FO": "NFO",
    "BFO": "BFO", "BSE_FO": "BFO",
    "CDS": "CDS", "CDE_FO": "CDS",
    "MCX": "MCX", "MCX_FO": "MCX",
    "NCX": "NCX", "NCDEX": "NCX",
}
SUPPORTED_EXCHANGES = frozenset(EXCHANGE_ALIASES.values())


@dataclass(frozen=True)
class Instrument:
    token: str
    symbol: str
    name: str
    exchange: str
    instrument_type: str
    expiry: str | None
    strike_raw: str | None
    strike_price: Decimal | None
    option_type: str | None
    lot_size: int
    tick_size: Decimal | None
    underlying: str | None

    def to_dict(self) -> dict[str, Any]:
        row = asdict(self)
        row["tick_size"] = str(self.tick_size) if self.tick_size is not None else None
        row["strike_price"] = (
            str(self.strike_price) if self.strike_price is not None else None
        )
        return row


@dataclass(frozen=True)
class InstrumentImportResult:
    instruments: tuple[Instrument, ...]
    skipped_rows: int
    unsupported_exchange_rows: int


@dataclass(frozen=True)
class HistoricalCandle:
    timestamp: datetime
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: int


def _optional_decimal(value: Any) -> Decimal | None:
    if value in (None, ""):
        return None
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    return parsed if parsed.is_finite() and parsed > 0 else None


def normalize_instrument_master(
    rows: Iterable[Mapping[str, Any]],
    *,
    exchanges: frozenset[str] = SUPPORTED_EXCHANGES,
) -> InstrumentImportResult:
    """Normalize Angel One instrument-master rows; never guesses missing contract data."""
    instruments: list[Instrument] = []
    seen: set[tuple[str, str]] = set()
    skipped = 0
    unsupported = 0

    for row in rows:
        try:
            token = str(row.get("token", "")).strip()
            symbol = str(row.get("symbol", "")).strip().upper()
            raw_exchange = str(row.get("exch_seg", "")).strip().upper()
            exchange = EXCHANGE_ALIASES.get(raw_exchange, raw_exchange)
            if not token or not symbol or not exchange:
                raise ValueError("missing token, symbol or exchange")
            if exchange not in exchanges:
                unsupported += 1
                continue
            key = (exchange, token)
            if key in seen:
                raise ValueError("duplicate exchange/token")
            lot_raw = row.get("lotsize", 1)
            lot_size = int(lot_raw or 1)
            if lot_size <= 0:
                raise ValueError("invalid lot size")
            expiry_raw = str(row.get("expiry", "")).strip()
            expiry = None
            if expiry_raw:
                # Angel One commonly supplies DDMMMYYYY; preserve unparseable values for audit.
                try:
                    expiry = datetime.strptime(expiry_raw.upper(), "%d%b%Y").date().isoformat()
                except ValueError as exc:
                    raise ValueError("invalid contract expiry format") from exc
            tick_size_raw = _optional_decimal(row.get("tick_size"))
            # Angel One expresses tick_size and option strike in paise.
            tick_size = tick_size_raw / Decimal(100) if tick_size_raw is not None else None
            strike_value = _optional_decimal(row.get("strike"))
            strike_price = strike_value / Decimal("100") if strike_value is not None else None
            option_type = "CE" if symbol.endswith("CE") else "PE" if symbol.endswith("PE") else None
            instrument = Instrument(
                token=token,
                symbol=symbol,
                name=str(row.get("name", "")).strip(),
                exchange=exchange,
                instrument_type=str(row.get("instrumenttype", "")).strip().upper(),
                expiry=expiry,
                strike_raw=str(row.get("strike")).strip() if row.get("strike") not in (None, "") else None,
                strike_price=strike_price,
                option_type=option_type,
                lot_size=lot_size,
                tick_size=tick_size,
                underlying=str(row.get("name", "")).strip().upper() or None,
            )
            instruments.append(instrument)
            seen.add(key)
        except (TypeError, ValueError, OverflowError):
            skipped += 1

    return InstrumentImportResult(tuple(instruments), skipped, unsupported)


def normalize_historical_candles(
    rows: Iterable[Sequence[Any]],
) -> list[HistoricalCandle]:
    """Validate SmartAPI candle rows: [timestamp, open, high, low, close, volume]."""
    candles: list[HistoricalCandle] = []
    previous_timestamp: datetime | None = None
    for index, row in enumerate(rows):
        if len(row) != 6:
            raise ValueError(f"Candle row {index} must contain exactly 6 values")
        try:
            timestamp = datetime.fromisoformat(str(row[0]))
            if timestamp.tzinfo is None or timestamp.utcoffset() is None:
                raise ValueError("timestamp must include a timezone")
            prices = [Decimal(str(value)) for value in row[1:5]]
            volume_decimal = Decimal(str(row[5]))
            if any(not value.is_finite() or value <= 0 for value in prices):
                raise ValueError("OHLC prices must be finite and positive")
            if not volume_decimal.is_finite() or volume_decimal < 0 or volume_decimal != volume_decimal.to_integral_value():
                raise ValueError("volume must be a non-negative integer")
            open_price, high, low, close = prices
            if high < max(open_price, close, low) or low > min(open_price, close, high):
                raise ValueError("inconsistent OHLC range")
            if previous_timestamp is not None and timestamp <= previous_timestamp:
                raise ValueError("candle timestamps must be strictly increasing and unique")
            candle = HistoricalCandle(timestamp, open_price, high, low, close, int(volume_decimal))
        except (InvalidOperation, TypeError, ValueError) as exc:
            raise ValueError(f"Invalid candle row {index}: {exc}") from exc
        candles.append(candle)
        previous_timestamp = timestamp
    return candles


def parse_instrument_master(payload: bytes) -> InstrumentImportResult:
    """Parse the public Angel One JSON master after enforcing a download-size limit."""
    if not payload or len(payload) > MAX_INSTRUMENT_MASTER_BYTES:
        raise ValueError("Instrument master is empty or exceeds the 80 MiB safety limit")
    try:
        rows = json.loads(payload)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("Instrument master is not valid UTF-8 JSON") from exc
    if not isinstance(rows, list):
        raise TypeError("Instrument master JSON root must be an array")
    if not rows or not all(isinstance(row, dict) for row in rows):
        raise ValueError("Instrument master must contain a non-empty array of objects")
    return normalize_instrument_master(rows)


def download_instrument_master(*, timeout_seconds: float = 45.0) -> InstrumentImportResult:
    """Download the public daily scrip master; no broker login or secret is required."""
    if timeout_seconds <= 0:
        raise ValueError("timeout_seconds must be positive")
    try:
        with (
            httpx.Client(timeout=timeout_seconds, follow_redirects=True) as client,
            client.stream("GET", INSTRUMENT_MASTER_URL) as response,
        ):
                response.raise_for_status()
                content_length = response.headers.get("content-length")
                if content_length and int(content_length) > MAX_INSTRUMENT_MASTER_BYTES:
                    raise ValueError("Instrument master exceeds the 80 MiB safety limit")
                chunks: list[bytes] = []
                total = 0
                for chunk in response.iter_bytes():
                    total += len(chunk)
                    if total > MAX_INSTRUMENT_MASTER_BYTES:
                        raise ValueError("Instrument master exceeds the 80 MiB safety limit")
                    chunks.append(chunk)
        return parse_instrument_master(b"".join(chunks))
    except httpx.HTTPError as exc:
        raise RuntimeError(f"Angel One instrument master download failed: {exc}") from exc


def instrument_to_supabase_row(
    instrument: Instrument, *, updated_at: datetime
) -> dict[str, Any]:
    """Map a normalized contract into the existing public.instruments schema."""
    if updated_at.tzinfo is None or updated_at.utcoffset() is None:
        raise ValueError("updated_at must be timezone-aware")
    if instrument.exchange in {"NSE", "BSE"}:
        segment = "equity" if instrument.instrument_type in {"", "EQ"} else "other"
    elif instrument.exchange in {"NFO", "BFO"}:
        if instrument.option_type:
            segment = "options"
        elif instrument.instrument_type.startswith("FUT"):
            segment = "futures"
        else:
            segment = "other"
    elif instrument.exchange == "CDS":
        segment = "currency"
    elif instrument.exchange in {"MCX", "NCX"}:
        segment = "commodity"
    else:
        segment = "other"
    return {
        "exchange": instrument.exchange,
        "symbol": instrument.symbol,
        "name": instrument.name or None,
        "segment": segment,
        "instrument_type": instrument.instrument_type or None,
        "expiry_date": instrument.expiry,
        "strike_price": str(instrument.strike_price) if instrument.strike_price is not None else None,
        "option_type": instrument.option_type,
        "lot_size": instrument.lot_size,
        "symbol_token": instrument.token,
        "tick_size": str(instrument.tick_size) if instrument.tick_size is not None else None,
        "source": "angel_one",
        "is_active": True,
        "instrument_master_updated_at": updated_at.isoformat(),
    }
