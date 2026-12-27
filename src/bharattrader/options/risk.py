from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class OptionBuySizing:
    option_type: str
    lots: int
    quantity: int
    premium: float
    lot_size: int
    premium_at_risk: float
    unused_risk_budget: float


def size_long_option_buy(
    *, option_type: str, premium: float, lot_size: int, risk_budget_inr: float
) -> OptionBuySizing:
    """Size a long CE/PE paper trade by premium paid; fees/slippage excluded."""
    normalized_type = option_type.upper()
    if normalized_type not in {"CE", "PE"}:
        raise ValueError("Only long CE and PE are supported in the initial release")
    if premium <= 0 or lot_size <= 0 or risk_budget_inr <= 0:
        raise ValueError("Premium, lot size and risk budget must be positive")
    risk_per_lot = premium * lot_size
    lots = int(risk_budget_inr // risk_per_lot)
    quantity = lots * lot_size
    premium_at_risk = quantity * premium
    return OptionBuySizing(
        option_type=normalized_type, lots=lots, quantity=quantity, premium=premium,
        lot_size=lot_size, premium_at_risk=premium_at_risk,
        unused_risk_budget=risk_budget_inr - premium_at_risk,
    )
