-- WhatsApp inbox logging completeness
-- Source of truth: whatsapp_log (tenant-scoped). Never mix tenants.

ALTER TABLE whatsapp_log
  ADD COLUMN IF NOT EXISTS sender_type TEXT DEFAULT NULL;
-- sender_type: user | bot | human | system

COMMENT ON COLUMN whatsapp_log.sender_type IS
  'user=inbound customer, bot=AI outbound, human=counsellor outbound, system=internal';

-- Fast per-thread reads (dashboard conversation pane)
CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_from_created
  ON whatsapp_log (tenant_id, from_number, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_id
  ON whatsapp_log (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_from_direction
  ON whatsapp_log (tenant_id, from_number, direction, created_at DESC);

-- Idempotent Meta retries (NULL message_id allowed multiple times)
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_log_tenant_message_id
  ON whatsapp_log (tenant_id, message_id)
  WHERE message_id IS NOT NULL AND message_id <> '' AND message_id <> 'unknown';
