-- Migration: Tenant bot health monitoring
-- Purpose: Store per-tenant probe/chat health samples and current status rollups
-- Date: 2026-07-20

CREATE TABLE IF NOT EXISTS tenant_health_checks (
    id BIGSERIAL PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('probe', 'chat')),
    status TEXT NOT NULL CHECK (status IN ('ok', 'slow', 'error')),
    latency_ms INTEGER,
    error_class TEXT,
    error_detail TEXT,
    http_status INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_health_checks_tenant_created
    ON tenant_health_checks (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tenant_health_checks_created
    ON tenant_health_checks (created_at DESC);

CREATE TABLE IF NOT EXISTS tenant_health_snapshots (
    tenant_id TEXT PRIMARY KEY,
    overall_status TEXT NOT NULL CHECK (overall_status IN ('up', 'slow', 'down', 'unknown')),
    primary_reason TEXT,
    p95_latency_ms INTEGER,
    error_rate DOUBLE PRECISION,
    last_ok_at TIMESTAMPTZ,
    last_error_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_health_snapshots_status
    ON tenant_health_snapshots (overall_status);
