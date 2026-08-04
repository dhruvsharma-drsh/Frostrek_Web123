-- Drop PAYG credit schema after subscription migration.
-- Prerequisites: New-DB-BACKEND code that no longer queries these objects.
-- Keep: subscription_plans, tenant_subscriptions, conversation_usage_*,
--       billing_charges, billing_webhook_events, usage_logs.

BEGIN;

DROP TABLE IF EXISTS credit_alerts CASCADE;
DROP TABLE IF EXISTS credit_transactions CASCADE;
DROP TABLE IF EXISTS credit_costs CASCADE;
DROP TABLE IF EXISTS bot_wallet CASCADE;
DROP TABLE IF EXISTS tenant_wallet CASCADE;
DROP TABLE IF EXISTS payg_config CASCADE;
DROP TABLE IF EXISTS model_credit_rates CASCADE;

ALTER TABLE tenants DROP COLUMN IF EXISTS credits_remaining;
ALTER TABLE tenants DROP COLUMN IF EXISTS credits_used;

ALTER TABLE scrape_jobs DROP COLUMN IF EXISTS credits_allocated;
ALTER TABLE scrape_jobs DROP COLUMN IF EXISTS credits_consumed;
ALTER TABLE scrape_jobs DROP COLUMN IF EXISTS credits_remaining;

COMMIT;
