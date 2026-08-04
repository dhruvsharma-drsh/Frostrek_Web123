"""Circuit Breaker Pattern — CAP Theorem Availability Enforcement.

Implements the circuit breaker pattern for external service calls
(LLM APIs, Redis, database, third-party APIs) to prevent cascade
failures and enforce the AP/CP trade-offs defined in cap_config.

States:
  CLOSED  → Normal operation, requests flow through
  OPEN    → Service is down, requests fail-fast or use fallback
  HALF_OPEN → Testing if service recovered (limited requests)

CAP Theorem Integration:
  - AP subsystems: Circuit breaker returns fallback on OPEN
  - CP subsystems: Circuit breaker raises exception on OPEN
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Callable, Optional

from logger_config import logger


class CircuitState(str, Enum):
    CLOSED = "CLOSED"
    OPEN = "OPEN"
    HALF_OPEN = "HALF_OPEN"


@dataclass
class CircuitBreakerStats:
    """Runtime statistics for a circuit breaker."""

    total_calls: int = 0
    successful_calls: int = 0
    failed_calls: int = 0
    rejected_calls: int = 0
    last_failure_time: float = 0.0
    last_success_time: float = 0.0
    consecutive_failures: int = 0
    state_changes: int = 0


class CircuitBreaker:
    """Thread-safe circuit breaker for external service calls.

    Parameters
    ----------
    name : str
        Identifier for this circuit breaker (e.g., "llm_api", "redis").
    failure_threshold : int
        Number of consecutive failures before opening the circuit.
    recovery_timeout : float
        Seconds to wait before transitioning from OPEN to HALF_OPEN.
    half_open_max_calls : int
        Max calls allowed in HALF_OPEN state before deciding.
    """

    def __init__(
        self,
        name: str,
        failure_threshold: int = 5,
        recovery_timeout: float = 30.0,
        half_open_max_calls: int = 1,
    ) -> None:
        self.name = name
        self.failure_threshold = failure_threshold
        self.recovery_timeout = recovery_timeout
        self.half_open_max_calls = half_open_max_calls

        self._state = CircuitState.CLOSED
        self._lock = threading.Lock()
        self._stats = CircuitBreakerStats()
        self._half_open_calls = 0
        self._last_state_change = time.time()

    @property
    def state(self) -> CircuitState:
        with self._lock:
            if self._state == CircuitState.OPEN:
                if time.time() - self._stats.last_failure_time >= self.recovery_timeout:
                    self._transition_to(CircuitState.HALF_OPEN)
            return self._state

    @property
    def stats(self) -> CircuitBreakerStats:
        return self._stats

    def _transition_to(self, new_state: CircuitState) -> None:
        """Internal state transition (must be called under lock)."""
        old_state = self._state
        self._state = new_state
        self._last_state_change = time.time()
        self._stats.state_changes += 1

        if new_state == CircuitState.HALF_OPEN:
            self._half_open_calls = 0

        logger.info(
            "[CIRCUIT_BREAKER] %s: %s → %s (failures=%d, threshold=%d)",
            self.name,
            old_state.value,
            new_state.value,
            self._stats.consecutive_failures,
            self.failure_threshold,
        )

    def record_success(self) -> None:
        """Record a successful call."""
        with self._lock:
            self._stats.total_calls += 1
            self._stats.successful_calls += 1
            self._stats.last_success_time = time.time()
            self._stats.consecutive_failures = 0

            if self._state == CircuitState.HALF_OPEN:
                self._transition_to(CircuitState.CLOSED)

    def record_failure(self) -> None:
        """Record a failed call."""
        with self._lock:
            self._stats.total_calls += 1
            self._stats.failed_calls += 1
            self._stats.last_failure_time = time.time()
            self._stats.consecutive_failures += 1

            if self._state == CircuitState.HALF_OPEN:
                self._transition_to(CircuitState.OPEN)
            elif (
                self._state == CircuitState.CLOSED
                and self._stats.consecutive_failures >= self.failure_threshold
            ):
                self._transition_to(CircuitState.OPEN)

    def can_execute(self) -> bool:
        """Check if a call is allowed through the circuit.

        Returns True if the call should proceed, False if it should
        be rejected (circuit is OPEN).
        """
        current_state = self.state  # Triggers auto-recovery check

        if current_state == CircuitState.CLOSED:
            return True

        if current_state == CircuitState.HALF_OPEN:
            with self._lock:
                if self._half_open_calls < self.half_open_max_calls:
                    self._half_open_calls += 1
                    return True
                return False

        # OPEN state
        with self._lock:
            self._stats.rejected_calls += 1
        return False

    def call(
        self,
        func: Callable,
        *args: Any,
        fallback: Optional[Callable] = None,
        **kwargs: Any,
    ) -> Any:
        """Execute a function through the circuit breaker.

        Parameters
        ----------
        func : callable
            The function to execute.
        fallback : callable, optional
            Function to call if the circuit is open (AP mode).
            If None and circuit is open, raises CircuitOpenError.

        Returns
        -------
        Any
            Result of func() or fallback().

        Raises
        ------
        CircuitOpenError
            If circuit is open and no fallback is provided.
        """
        if not self.can_execute():
            if fallback is not None:
                logger.info(
                    "[CIRCUIT_BREAKER] %s: OPEN → using fallback",
                    self.name,
                )
                return fallback(*args, **kwargs)
            raise CircuitOpenError(
                f"Circuit breaker '{self.name}' is OPEN. "
                f"Service unavailable after {self._stats.consecutive_failures} failures."
            )

        try:
            result = func(*args, **kwargs)
            self.record_success()
            return result
        except Exception as e:
            self.record_failure()
            if fallback is not None and self.state == CircuitState.OPEN:
                logger.warning(
                    "[CIRCUIT_BREAKER] %s: call failed, using fallback: %s",
                    self.name,
                    e,
                )
                return fallback(*args, **kwargs)
            raise

    async def async_call(
        self,
        func: Callable,
        *args: Any,
        fallback: Optional[Callable] = None,
        **kwargs: Any,
    ) -> Any:
        """Execute an async function through the circuit breaker."""
        if not self.can_execute():
            if fallback is not None:
                logger.info(
                    "[CIRCUIT_BREAKER] %s: OPEN → using async fallback",
                    self.name,
                )
                return await fallback(*args, **kwargs)
            raise CircuitOpenError(
                f"Circuit breaker '{self.name}' is OPEN."
            )

        try:
            result = await func(*args, **kwargs)
            self.record_success()
            return result
        except Exception as e:
            self.record_failure()
            if fallback is not None and self.state == CircuitState.OPEN:
                return await fallback(*args, **kwargs)
            raise

    def get_health(self) -> dict:
        """Return health status for monitoring endpoints."""
        return {
            "name": self.name,
            "state": self.state.value,
            "stats": {
                "total_calls": self._stats.total_calls,
                "successful": self._stats.successful_calls,
                "failed": self._stats.failed_calls,
                "rejected": self._stats.rejected_calls,
                "consecutive_failures": self._stats.consecutive_failures,
            },
            "config": {
                "failure_threshold": self.failure_threshold,
                "recovery_timeout_seconds": self.recovery_timeout,
            },
        }


class CircuitOpenError(Exception):
    """Raised when a circuit breaker is open and no fallback is available."""

    pass


# ── Global Circuit Breakers ──────────────────────────────────────────
# Pre-configured breakers for each external dependency.

llm_circuit = CircuitBreaker(
    name="llm_api",
    failure_threshold=3,
    recovery_timeout=30.0,
    half_open_max_calls=1,
)

redis_circuit = CircuitBreaker(
    name="redis",
    failure_threshold=5,
    recovery_timeout=15.0,
    half_open_max_calls=2,
)

database_circuit = CircuitBreaker(
    name="database",
    failure_threshold=5,
    recovery_timeout=30.0,
    half_open_max_calls=1,
)

external_api_circuit = CircuitBreaker(
    name="external_api",
    failure_threshold=3,
    recovery_timeout=60.0,
    half_open_max_calls=1,
)


def get_all_circuit_health() -> dict:
    """Return health status for all circuit breakers."""
    return {
        "llm_api": llm_circuit.get_health(),
        "redis": redis_circuit.get_health(),
        "database": database_circuit.get_health(),
        "external_api": external_api_circuit.get_health(),
    }
