-- Sent chatbot proposals / quotations for dashboard listing
CREATE TABLE IF NOT EXISTS proposals (
    id BIGSERIAL PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    session_id TEXT,
    recipient_name TEXT,
    recipient_email TEXT NOT NULL,
    subject TEXT,
    filename TEXT,
    docx_data BYTEA,
    plain_preview TEXT,
    source TEXT DEFAULT 'chat',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_proposals_tenant_created
    ON proposals (tenant_id, created_at DESC);
