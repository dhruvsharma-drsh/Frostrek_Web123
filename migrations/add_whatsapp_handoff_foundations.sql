-- WhatsApp handoff foundations (deploy-time; never on request paths)

ALTER TABLE session_state
  ADD COLUMN IF NOT EXISTS bot_paused BOOLEAN DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_session_state_tenant_session
  ON session_state (tenant_id, session_id);

CREATE TABLE IF NOT EXISTS whatsapp_session_bridge (
  wa_session_id TEXT PRIMARY KEY,
  website_session_id TEXT,
  tenant_id TEXT NOT NULL,
  user_phone TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_from_direction
  ON whatsapp_log (tenant_id, from_number, direction, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_id
  ON whatsapp_log (tenant_id, created_at DESC);
