"""Shared Razorpay client."""

from __future__ import annotations

import os
import threading

import razorpay

from config import settings

_client = None
_lock = threading.Lock()


def get_razorpay_client() -> razorpay.Client:
    global _client
    if _client is None:
        with _lock:
            if _client is None:
                key_id = settings.RAZORPAY_KEY_ID or os.getenv("RAZORPAY_KEY_ID", "")
                key_secret = settings.RAZORPAY_KEY_SECRET or os.getenv("RAZORPAY_KEY_SECRET", "")
                _client = razorpay.Client(auth=(key_id, key_secret))
    return _client
