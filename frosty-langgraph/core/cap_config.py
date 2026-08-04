"""CAP Theorem Configuration — Consistency/Availability Trade-offs.

The CAP theorem states that a distributed system can only guarantee
two of three properties: Consistency, Availability, Partition Tolerance.

Since network partitions are inevitable in production, we must choose
between Consistency and Availability for each subsystem:

┌───────────────────────────────────────────────────────┐
│  Subsystem           │  CAP Choice  │  Rationale     │
│──────────────────────│──────────────│────────────────│
│  Chat Response       │  AP          │  Always reply  │
│  Session State       │  AP          │  Eventual      │
│  RAG Retrieval       │  AP          │  Degraded OK   │
│  Credit/Billing      │  CP          │  No overspend  │
│  Audit Logging       │  CP          │  SOC2 mandate  │
│  Calendar Booking    │  CP          │  No double-book│
│  Email Sending       │  CP          │  No duplicates │
└───────────────────────────────────────────────────────┘

AP (Availability + Partition Tolerance):
  - System always responds, even with stale/partial data
  - Uses eventual consistency, caching, graceful degradation

CP (Consistency + Partition Tolerance):
  - System may reject requests to maintain correctness
  - Uses transactions, row locks, idempotency keys
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from enum import Enum
from typing import Dict


class CAPMode(str, Enum):
    """CAP theorem operating mode for a subsystem."""

    AP = "AP"  # Availability + Partition Tolerance
    CP = "CP"  # Consistency + Partition Tolerance


@dataclass
class SubsystemConfig:
    """Configuration for a single subsystem's CAP behavior."""

    name: str
    mode: CAPMode
    description: str
    # For AP systems: max staleness allowed (seconds)
    max_stale_seconds: int = 60
    # For CP systems: timeout before failing (seconds)
    consistency_timeout_seconds: int = 10
    # Circuit breaker: failures before opening
    circuit_breaker_threshold: int = 5
    # Circuit breaker: seconds to wait before half-open
    circuit_breaker_cooldown: int = 30


@dataclass
class CAPConfig:
    """Global CAP theorem configuration for the Frosty system."""

    subsystems: Dict[str, SubsystemConfig] = field(default_factory=dict)

    def __post_init__(self) -> None:
        """Initialize default subsystem configurations."""
        defaults = [
            SubsystemConfig(
                name="chat_response",
                mode=CAPMode.AP,
                description="Chat responses must always be available",
                max_stale_seconds=300,
                circuit_breaker_threshold=3,
                circuit_breaker_cooldown=30,
            ),
            SubsystemConfig(
                name="session_state",
                mode=CAPMode.AP,
                description="Session state uses eventual consistency",
                max_stale_seconds=60,
                circuit_breaker_threshold=5,
                circuit_breaker_cooldown=15,
            ),
            SubsystemConfig(
                name="rag_retrieval",
                mode=CAPMode.AP,
                description="RAG can degrade gracefully without vectors",
                max_stale_seconds=3600,
                circuit_breaker_threshold=3,
                circuit_breaker_cooldown=60,
            ),
            SubsystemConfig(
                name="credit_billing",
                mode=CAPMode.CP,
                description="Billing must be consistent — no overspend",
                consistency_timeout_seconds=10,
                circuit_breaker_threshold=5,
                circuit_breaker_cooldown=30,
            ),
            SubsystemConfig(
                name="audit_logging",
                mode=CAPMode.CP,
                description="Audit logs must be consistent — SOC2 mandate",
                consistency_timeout_seconds=15,
                circuit_breaker_threshold=10,
                circuit_breaker_cooldown=60,
            ),
            SubsystemConfig(
                name="calendar_booking",
                mode=CAPMode.CP,
                description="Calendar must be consistent — no double-booking",
                consistency_timeout_seconds=15,
                circuit_breaker_threshold=3,
                circuit_breaker_cooldown=60,
            ),
            SubsystemConfig(
                name="email_sending",
                mode=CAPMode.CP,
                description="Email must be consistent — no duplicate sends",
                consistency_timeout_seconds=30,
                circuit_breaker_threshold=3,
                circuit_breaker_cooldown=120,
            ),
        ]

        for config in defaults:
            if config.name not in self.subsystems:
                self.subsystems[config.name] = config

    def get_subsystem(self, name: str) -> SubsystemConfig:
        """Get configuration for a subsystem."""
        return self.subsystems.get(
            name,
            SubsystemConfig(
                name=name,
                mode=CAPMode.AP,
                description=f"Default AP config for {name}",
            ),
        )

    def is_ap(self, subsystem: str) -> bool:
        """Check if a subsystem operates in AP mode."""
        return self.get_subsystem(subsystem).mode == CAPMode.AP

    def is_cp(self, subsystem: str) -> bool:
        """Check if a subsystem operates in CP mode."""
        return self.get_subsystem(subsystem).mode == CAPMode.CP


# Singleton configuration
cap_config = CAPConfig()
