"""Billing module tests."""

from billing.exclusions import is_billable_session
from billing.plans import compute_conversation_limit


def test_prewarm_excluded():
    assert is_billable_session("__frosty_prewarm__") is False
    assert is_billable_session("tenant--website--sess_abc") is True


def test_conversation_limit_with_addons():
    assert compute_conversation_limit(1000, 1, 1) == 1500
    assert compute_conversation_limit(2000, 0, 0) == 2000
