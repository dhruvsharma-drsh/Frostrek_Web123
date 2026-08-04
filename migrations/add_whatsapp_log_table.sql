-- Migration: Add WhatsApp Message Log Table
-- Purpose: Track inbound/outbound messages for 24-hour window checks and debugging
-- Date: 2026-04-02

-- Create the whatsapp_log table
CREATE TABLE IF NOT EXISTS whatsapp_log (
    id SERIAL PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    from_number TEXT NOT NULL,
    to_number TEXT,
    direction TEXT NOT NULL,  -- 'inbound' or 'outbound'
    message_id TEXT,
    message_body TEXT,
    status TEXT DEFAULT 'sent',  -- sent, delivered, failed, received
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Add index for efficient 24-hour window lookups
-- Used by is_within_24hr_window() function
CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_from_direction 
ON whatsapp_log(tenant_id, from_number, direction, created_at DESC);

-- Add index for general queries by tenant
CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_id 
ON whatsapp_log(tenant_id, created_at DESC);

-- Note: This table is automatically created by init_conversation_table() in db_config.py
-- This migration is provided for manual database setup or Supabase migrations
