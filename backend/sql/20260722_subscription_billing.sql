-- Subscription billing (Growth / Dominance) — replaces PAYG as commercial model

CREATE TABLE IF NOT EXISTS subscription_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    setup_fee_inr INTEGER NOT NULL DEFAULT 30000,
    monthly_retainer_inr INTEGER NOT NULL,
    conversation_limit INTEGER NOT NULL,
    overage_rate_inr INTEGER NOT NULL,
    included_website INTEGER NOT NULL DEFAULT 1,
    included_whatsapp INTEGER NOT NULL DEFAULT 1,
    includes_analytics BOOLEAN NOT NULL DEFAULT FALSE,
    addon_conversation_bonus INTEGER NOT NULL DEFAULT 250,
    addon_price_inr INTEGER NOT NULL DEFAULT 15000,
    razorpay_plan_id TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL UNIQUE,
    plan_id UUID NOT NULL REFERENCES subscription_plans(id),
    status TEXT NOT NULL DEFAULT 'pending',
    period_start TIMESTAMPTZ,
    period_end TIMESTAMPTZ,
    razorpay_subscription_id TEXT UNIQUE,
    razorpay_customer_id TEXT,
    setup_paid_at TIMESTAMPTZ,
    setup_waived BOOLEAN NOT NULL DEFAULT FALSE,
    extra_website_count INTEGER NOT NULL DEFAULT 0,
    extra_whatsapp_count INTEGER NOT NULL DEFAULT 0,
    is_internal BOOLEAN NOT NULL DEFAULT FALSE,
    past_due_since TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS conversation_usage_periods (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    period_start TIMESTAMPTZ NOT NULL,
    period_end TIMESTAMPTZ NOT NULL,
    limit_snapshot INTEGER NOT NULL DEFAULT 0,
    used INTEGER NOT NULL DEFAULT 0,
    overage_count INTEGER NOT NULL DEFAULT 0,
    website_count INTEGER NOT NULL DEFAULT 0,
    whatsapp_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, period_start)
);

CREATE TABLE IF NOT EXISTS conversation_usage_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    period_start TIMESTAMPTZ NOT NULL,
    billable_key TEXT NOT NULL,
    session_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    is_overage BOOLEAN NOT NULL DEFAULT FALSE,
    counted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, period_start, billable_key)
);

CREATE TABLE IF NOT EXISTS billing_charges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    charge_type TEXT NOT NULL,
    amount_inr INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    idempotency_key TEXT UNIQUE,
    razorpay_order_id TEXT,
    razorpay_payment_id TEXT,
    razorpay_subscription_id TEXT,
    period_start TIMESTAMPTZ,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS billing_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    payload JSONB NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_subscriptions_status ON tenant_subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_conversation_usage_periods_tenant ON conversation_usage_periods(tenant_id, period_start DESC);
CREATE INDEX IF NOT EXISTS idx_billing_charges_tenant ON billing_charges(tenant_id, created_at DESC);

INSERT INTO subscription_plans (
    code, name, setup_fee_inr, monthly_retainer_inr, conversation_limit,
    overage_rate_inr, included_website, included_whatsapp, includes_analytics
) VALUES
    ('growth', 'Growth', 30000, 30000, 1000, 35, 1, 1, FALSE),
    ('dominance', 'Dominance', 30000, 50000, 2000, 30, 1, 1, TRUE)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    setup_fee_inr = EXCLUDED.setup_fee_inr,
    monthly_retainer_inr = EXCLUDED.monthly_retainer_inr,
    conversation_limit = EXCLUDED.conversation_limit,
    overage_rate_inr = EXCLUDED.overage_rate_inr,
    includes_analytics = EXCLUDED.includes_analytics,
    updated_at = NOW();
