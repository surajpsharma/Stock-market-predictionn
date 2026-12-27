import pytest

from bharattrader.options.risk import size_long_option_buy


def test_long_option_quantity_respects_lot_and_budget() -> None:
    result = size_long_option_buy(
        option_type="CE", premium=125, lot_size=25, risk_budget_inr=10000
    )
    assert result.lots == 3
    assert result.quantity == 75
    assert result.quantity % result.lot_size == 0
    assert result.premium_at_risk == 9375
    assert result.premium_at_risk <= 10000


def test_long_put_is_supported() -> None:
    result = size_long_option_buy(
        option_type="pe", premium=80, lot_size=50, risk_budget_inr=5000
    )
    assert result.option_type == "PE"
    assert result.quantity == 50


def test_short_options_are_rejected() -> None:
    with pytest.raises(ValueError, match="Only long CE and PE"):
        size_long_option_buy(
            option_type="SELL_CE", premium=100, lot_size=25, risk_budget_inr=10000
        )
