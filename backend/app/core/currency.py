"""Currency conversion helpers for estimated model costs."""

from app.core import config


def get_usd_to_cny_rate() -> float:
    return config.settings.USD_TO_CNY_RATE


def usd_to_cny(amount_usd: float | None, *, digits: int = 6) -> float | None:
    if amount_usd is None:
        return None
    return round(amount_usd * get_usd_to_cny_rate(), digits)
