-- Human handoff MVP — request queue backing atomic claim + notifications.

CREATE TABLE IF NOT EXISTS handoff_requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     TEXT NOT NULL,
  session_id    TEXT NOT NULL,
  channel       TEXT NOT NULL,
  trigger       TEXT NOT NULL,
  trigger_meta  JSONB NOT NULL DEFAULT '{}'::jsonb,
  status        TEXT NOT NULL DEFAULT 'pending',
  claimed_by    TEXT,
  claimed_at    TIMESTAMPTZ,
  resolved_at   TIMESTAMPTZ,
  expires_at    TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '15 minutes',
  request_key   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_handoff_open_per_session
  ON handoff_requests (tenant_id, session_id)
  WHERE status IN ('pending', 'claimed');

CREATE UNIQUE INDEX IF NOT EXISTS uq_handoff_request_key
  ON handoff_requests (tenant_id, request_key)
  WHERE request_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_handoff_requests_tenant_status_created
  ON handoff_requests (tenant_id, status, created_at DESC);

ALTER TABLE handoff_events
  ADD COLUMN IF NOT EXISTS request_id UUID;

CREATE INDEX IF NOT EXISTS idx_handoff_events_request_id
  ON handoff_events (request_id)
  WHERE request_id IS NOT NULL;
