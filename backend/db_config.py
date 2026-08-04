import re
from typing import Any
import os
import asyncpg
from dotenv import load_dotenv

from config import settings
from logger_config import logger

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")
_pool = None

async def get_pool():
    global _pool
    if _pool is None:
        # Keep small: Supabase free/session limits are tight; transaction pooler
        # still benefits from fewer concurrent clients from this process.
        _pool = await asyncpg.create_pool(
            DATABASE_URL,
            min_size=1,
            max_size=3,
            statement_cache_size=0,
            timeout=15,
            command_timeout=30,
        )
    return _pool

def _mask_db_url(url: str) -> str:
    if not url:
        return ""
    # masks postgresql://user:password@host...
    return re.sub(r"://([^:]+):([^@]+)@", r"://\1:***@", url)

def init_conversation_table() -> None:
    """
    Create the conversation_memory table if it does not exist.
    Safe to call multiple times (idempotent).
    """
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        # ?????? Core Tenant Tables ??????????????????????????????????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenants (
                tenant_id TEXT PRIMARY KEY,
                owner_name TEXT NOT NULL,
                owner_email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                company_name TEXT,
                industry TEXT,
                phone TEXT,
                api_key TEXT UNIQUE,
                status TEXT NOT NULL DEFAULT 'active',
                plan TEXT NOT NULL DEFAULT 'starter',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                whatsapp_activated_at TIMESTAMPTZ,
                connected_to_whatsapp BOOLEAN DEFAULT FALSE
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS bot_config (
                tenant_id TEXT PRIMARY KEY,
                bot_name TEXT DEFAULT 'Frosty',
                tone TEXT DEFAULT 'Professional',
                model_provider TEXT DEFAULT 'gemini',
                active_model TEXT DEFAULT 'gemini-3.5-flash',
                active_model_name TEXT DEFAULT 'Gemini 3.5 Flash',
                persona TEXT DEFAULT '',
                language TEXT DEFAULT 'English',
                fallback_message TEXT DEFAULT 'I''m sorry, I didn''t understand that. Can you rephrase?',
                contact_email TEXT,
                working_hours TEXT,
                meeting_start_time TEXT DEFAULT '09:00',
                meeting_end_time TEXT DEFAULT '17:00',
                enabled_channels TEXT[] DEFAULT '{website}',
                widget_color TEXT DEFAULT '#00d4ff',
                widget_position TEXT DEFAULT 'right',
                widget_welcome TEXT DEFAULT 'Hi! Ask me anything.',
                widget_quick_replies TEXT DEFAULT 'What do you do?,Schedule a meeting,Send me info',
                widget_placeholder TEXT DEFAULT 'Type your message...',
                widget_powered_by BOOLEAN DEFAULT TRUE,
                widget_auto_open BOOLEAN DEFAULT FALSE,
                widget_auto_open_delay INTEGER DEFAULT 5,
                widget_avatar_url TEXT DEFAULT '',
                brand_name TEXT,
                brand_logo_url TEXT,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_features (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                feature TEXT NOT NULL,
                is_enabled BOOLEAN DEFAULT TRUE,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                ai_insights_enabled BOOLEAN DEFAULT FALSE
            );
        """)
        cur.execute("""
            CREATE UNIQUE INDEX IF NOT EXISTS tenant_features_tenant_id_feature_key
            ON tenant_features (tenant_id, feature);
        """)

        # ?????? Conversation / Chat Tables ???????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS conversation_memory (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                metadata JSONB DEFAULT '{}'::jsonb,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS session_state (
                session_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                state_data TEXT NOT NULL,
                conversation_summary TEXT,
                last_tool_used TEXT,
                action_pending BOOLEAN DEFAULT FALSE,
                pending_action_data JSONB,
                last_summarized_msg_id INTEGER DEFAULT 0,
                bot_paused BOOLEAN DEFAULT FALSE,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS user_profile (
                session_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                name TEXT,
                email TEXT,
                preferred_language TEXT,
                timezone TEXT,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS conversation_summary (
                session_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                summary TEXT,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS chat_sessions (
                session_id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
                tenant_id TEXT NOT NULL,
                visitor_id TEXT,
                mode TEXT NOT NULL DEFAULT 'ai',
                taken_over_by TEXT,
                taken_over_at TIMESTAMPTZ,
                channel TEXT NOT NULL DEFAULT 'website',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS chat_logs (
                id BIGSERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                session_id TEXT NOT NULL,
                user_id TEXT DEFAULT '',
                role TEXT NOT NULL,
                message TEXT NOT NULL,
                intent TEXT DEFAULT '',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS handoff_events (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                tenant_id TEXT NOT NULL,
                session_id TEXT NOT NULL,
                event_type TEXT,
                admin_user_id TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS leads (
                id BIGSERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                session_id TEXT,
                name TEXT,
                email TEXT,
                phone TEXT,
                interest TEXT,
                source TEXT DEFAULT 'chat',
                follow_up_sent BOOLEAN DEFAULT FALSE,
                channel TEXT DEFAULT 'website',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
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
        """)

        # ?????? WhatsApp Tables ????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS whatsapp_credentials (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL UNIQUE,
                whatsapp_access_token TEXT NOT NULL,
                whatsapp_phone_number_id TEXT NOT NULL,
                whatsapp_business_account_id TEXT NOT NULL,
                display_phone_number TEXT,
                is_active BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS whatsapp_log (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                from_number TEXT NOT NULL,
                to_number TEXT,
                direction TEXT NOT NULL,
                message_id TEXT,
                message_body TEXT,
                status TEXT DEFAULT 'sent',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)
        try:
            cur.execute("CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_from_direction ON whatsapp_log(tenant_id, from_number, direction, created_at DESC);")
        except Exception:
            conn.rollback()
            pass
        try:
            cur.execute("CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_id ON whatsapp_log(tenant_id, created_at DESC);")
        except Exception:
            conn.rollback()
            pass

        cur.execute("""
            CREATE TABLE IF NOT EXISTS whatsapp_session_bridge (
                id SERIAL PRIMARY KEY,
                website_session_id TEXT NOT NULL,
                wa_session_id TEXT NOT NULL UNIQUE,
                tenant_id TEXT NOT NULL,
                user_phone TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # ?????? Integration Tables ???????????????????????????????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS google_oauth_tokens (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL UNIQUE,
                email TEXT,
                access_token TEXT,
                refresh_token TEXT,
                token_expiry TIMESTAMPTZ,
                scope TEXT,
                connected BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS slack_tokens (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT,
                bot_token TEXT,
                channel_id TEXT,
                channel_name TEXT,
                team_name TEXT,
                authed_user TEXT,
                connected BOOLEAN DEFAULT TRUE,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # ?????? Profile Change Tokens ??????????????????????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS profile_email_change_tokens (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                old_email TEXT NOT NULL,
                new_email TEXT NOT NULL,
                token TEXT NOT NULL UNIQUE,
                otp_code_hash TEXT,
                expires_at TIMESTAMPTZ NOT NULL,
                used_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)
        try:
            cur.execute("""
                CREATE INDEX IF NOT EXISTS idx_profile_email_change_tokens_lookup
                ON profile_email_change_tokens (token, expires_at, used_at)
            """)
        except Exception:
            conn.rollback()

        cur.execute("""
            CREATE TABLE IF NOT EXISTS profile_phone_change_tokens (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                old_phone TEXT,
                new_phone TEXT NOT NULL,
                otp_code_hash TEXT NOT NULL,
                expires_at TIMESTAMPTZ NOT NULL,
                used_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)
        try:
            cur.execute("""
                CREATE INDEX IF NOT EXISTS idx_profile_phone_change_tokens_lookup
                ON profile_phone_change_tokens (tenant_id, expires_at, used_at)
            """)
        except Exception:
            conn.rollback()

        # ?????? Social Media Tables ????????????????????????????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS social_accounts (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                platform TEXT NOT NULL,
                access_token TEXT NOT NULL,
                page_id TEXT,
                username TEXT,
                connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                token_expires_at TIMESTAMPTZ,
                refresh_token TEXT
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS social_posts (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                topic TEXT,
                article_title TEXT,
                article_url TEXT,
                instagram_copy TEXT,
                facebook_copy TEXT,
                linkedin_copy TEXT,
                image_url TEXT,
                platforms JSONB,
                status TEXT DEFAULT 'draft',
                custom_text TEXT,
                image_prompt TEXT,
                post_results JSONB,
                draft_mode BOOLEAN DEFAULT TRUE,
                brand_style TEXT,
                brand_name TEXT,
                image_header TEXT,
                image_footer TEXT,
                image_logo_url TEXT,
                scheduled_time TIMESTAMPTZ,
                error TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS social_scheduled_jobs (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                topic TEXT,
                platforms JSONB,
                scheduled_time TIMESTAMPTZ NOT NULL,
                skip_image BOOLEAN DEFAULT FALSE,
                repeat_interval TEXT,
                apscheduler_job_id TEXT,
                status TEXT DEFAULT 'queued',
                error TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # PAYG wallet tables retired — subscription billing owns commercial state.
        # Legacy CREATE TABLE blocks for tenant_wallet / bot_wallet / credit_* removed.

        cur.execute("""
            CREATE TABLE IF NOT EXISTS usage_logs (
                id BIGSERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                session_id TEXT,
                model TEXT NOT NULL,
                prompt_tokens INTEGER DEFAULT 0,
                completion_tokens INTEGER DEFAULT 0,
                total_tokens INTEGER DEFAULT 0,
                credits_burned NUMERIC DEFAULT 0,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # Subscription billing (Growth / Dominance)
        cur.execute("""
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
        """)
        cur.execute("""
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
        """)
        cur.execute("""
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
        """)
        cur.execute("""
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
        """)
        cur.execute("""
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
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS billing_webhook_events (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                event_id TEXT NOT NULL UNIQUE,
                event_type TEXT NOT NULL,
                payload JSONB NOT NULL,
                processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)
        try:
            cur.execute("""
                INSERT INTO subscription_plans (
                    code, name, setup_fee_inr, monthly_retainer_inr, conversation_limit,
                    overage_rate_inr, included_website, included_whatsapp, includes_analytics
                ) VALUES
                    ('growth', 'Growth', 30000, 30000, 1000, 35, 1, 1, FALSE),
                    ('dominance', 'Dominance', 30000, 50000, 2000, 30, 1, 1, TRUE)
                ON CONFLICT (code) DO UPDATE SET
                    monthly_retainer_inr = EXCLUDED.monthly_retainer_inr,
                    conversation_limit = EXCLUDED.conversation_limit,
                    overage_rate_inr = EXCLUDED.overage_rate_inr,
                    includes_analytics = EXCLUDED.includes_analytics,
                    updated_at = NOW()
            """)
        except Exception:
            conn.rollback()

        # model_credit_rates removed — PAYG retired

        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_alerts (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                alert_type TEXT NOT NULL,
                sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                resolved BOOLEAN NOT NULL DEFAULT FALSE
            );
        """)

        # ?????? AI / RAG Tables ????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????
        try:
            cur.execute("CREATE EXTENSION IF NOT EXISTS vector;")
            cur.execute("""
                CREATE TABLE IF NOT EXISTS knowledge_base_gemini (
                    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                    tenant_id TEXT NOT NULL,
                    chunk_text TEXT,
                    embedding VECTOR(768),
                    source_url TEXT,
                    page_type TEXT,
                    section TEXT,
                    scrape_job_id TEXT,
                    category TEXT,
                    bot_id TEXT NOT NULL DEFAULT 'website_bot',
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
            """)
        except Exception:
            conn.rollback()
            pass

        cur.execute("""
            CREATE TABLE IF NOT EXISTS scrape_jobs (
                job_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                url TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'queued',
                progress INTEGER NOT NULL DEFAULT 0,
                pages_scraped INTEGER NOT NULL DEFAULT 0,
                stopped_reason TEXT,
                pages_stopped_at INTEGER,
                completed_at TIMESTAMPTZ,
                error_message TEXT,
                bot_id TEXT NOT NULL DEFAULT 'website_bot',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # ?????? Onboarding Tables ??????????????????????????????????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS service_onboarding (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                tenant_id TEXT NOT NULL,
                service TEXT NOT NULL,
                step_bot_config BOOLEAN DEFAULT FALSE,
                step_knowledge_base BOOLEAN DEFAULT FALSE,
                step_billing BOOLEAN DEFAULT FALSE,
                step_api_key_unlocked BOOLEAN DEFAULT FALSE,
                step_integrations BOOLEAN DEFAULT FALSE,
                onboarding_completed BOOLEAN DEFAULT FALSE,
                started_at TIMESTAMPTZ DEFAULT NOW(),
                completed_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS unified_bot_onboarding (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                tenant_id TEXT NOT NULL UNIQUE,
                whatsapp_connect_type TEXT,
                kb_merge_status TEXT DEFAULT 'pending',
                kb_chunks_merged INTEGER DEFAULT 0,
                credentials_imported BOOLEAN DEFAULT FALSE,
                completed BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # ?????? Compliance Tables ??????????????????????????????????????????????????????????????????????????????????????????????????????????????????
        cur.execute("""
            CREATE TABLE IF NOT EXISTS audit_log (
                id BIGSERIAL PRIMARY KEY,
                action TEXT NOT NULL,
                actor_id TEXT NOT NULL DEFAULT 'system',
                actor_type TEXT NOT NULL DEFAULT 'system',
                tenant_id TEXT NOT NULL DEFAULT 'system',
                resource_type TEXT DEFAULT '',
                resource_id TEXT DEFAULT '',
                details JSONB,
                ip_address TEXT DEFAULT '',
                user_agent TEXT DEFAULT '',
                status TEXT DEFAULT 'success',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS user_consent (
                id BIGSERIAL PRIMARY KEY,
                session_id TEXT NOT NULL,
                tenant_id TEXT NOT NULL DEFAULT 'default',
                consent_type TEXT NOT NULL,
                granted BOOLEAN NOT NULL,
                consent_text TEXT DEFAULT '',
                ip_address TEXT DEFAULT '',
                user_agent TEXT DEFAULT '',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS idempotency_keys (
                idempotency_key TEXT PRIMARY KEY,
                result_data TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # pre-stage extensions (registration OTP, leads scoring, Google Workspace, health)
        for col_stmt in [
            "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN DEFAULT FALSE;",
            "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS onboarding_step INTEGER DEFAULT 1;",
            "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS email_verified BOOLEAN DEFAULT FALSE;",
            "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS registration_otp_hash TEXT;",
            "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS registration_otp_expires_at TIMESTAMPTZ;",
            "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS registration_otp_attempts INTEGER DEFAULT 0;",
            "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS registration_otp_last_sent_at TIMESTAMPTZ;",
            "ALTER TABLE leads ADD COLUMN IF NOT EXISTS score INTEGER;",
            "ALTER TABLE leads ADD COLUMN IF NOT EXISTS category TEXT;",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS whatsapp_phone_number_id TEXT;",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS whatsapp_waba_id TEXT;",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS meeting_timezone TEXT;",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS model_provider TEXT DEFAULT 'gemini';",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS active_model TEXT DEFAULT 'gemini-3.5-flash';",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS active_model_name TEXT DEFAULT 'Gemini 3.5 Flash';",
            "ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS force_global_model BOOLEAN DEFAULT FALSE;",
            "ALTER TABLE whatsapp_log ADD COLUMN IF NOT EXISTS sender_type TEXT DEFAULT NULL;",
            "ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS user_email TEXT;",
            "ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS visitor_id TEXT;",
            "ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS phone TEXT;",
            "ALTER TABLE conversation_memory ADD COLUMN IF NOT EXISTS user_email TEXT;",
            "ALTER TABLE tenant_google_workspace_account ADD COLUMN IF NOT EXISTS public_hours_schedule TEXT;",
            "ALTER TABLE tenant_google_workspace ADD COLUMN IF NOT EXISTS public_hours_schedule TEXT;",
        ]:
            try:
                cur.execute(col_stmt)
                conn.commit()
            except Exception:
                conn.rollback()

        # Optional legacy credit_costs table no longer seeded under subscription billing.

        try:
            cur.execute(
                "ALTER TABLE leads ADD CONSTRAINT leads_tenant_session_unique UNIQUE (tenant_id, session_id);"
            )
        except Exception:
            conn.rollback()

        for idx_stmt in [
            "CREATE INDEX IF NOT EXISTS idx_leads_tenant_score ON leads (tenant_id, score DESC);",
            "CREATE INDEX IF NOT EXISTS idx_proposals_tenant_created ON proposals (tenant_id, created_at DESC);",
            "CREATE INDEX IF NOT EXISTS idx_whatsapp_log_tenant_from_created ON whatsapp_log(tenant_id, from_number, created_at DESC);",
            "CREATE INDEX IF NOT EXISTS idx_kb_gemini_tenant_source ON knowledge_base_gemini(tenant_id, source_url);",
            "CREATE INDEX IF NOT EXISTS idx_kb_gemini_tenant_job ON knowledge_base_gemini(tenant_id, scrape_job_id);",
            """
                CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_log_tenant_message_id
                ON whatsapp_log (tenant_id, message_id)
                WHERE message_id IS NOT NULL AND message_id <> '' AND message_id <> 'unknown'
            """,
        ]:
            try:
                cur.execute(idx_stmt)
            except Exception as e:
                logger.warning("Index creation skipped: %s", e)
                conn.rollback()

        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_google_workspace (
                tenant_id TEXT PRIMARY KEY,
                booking_calendar_id TEXT NOT NULL DEFAULT 'primary',
                conflict_calendar_ids TEXT NOT NULL DEFAULT '["primary"]',
                synced_timezone TEXT,
                calendar_list_json TEXT,
                meeting_duration_min INTEGER NOT NULL DEFAULT 60,
                buffer_before_min INTEGER NOT NULL DEFAULT 0,
                buffer_after_min INTEGER NOT NULL DEFAULT 0,
                min_notice_min INTEGER NOT NULL DEFAULT 120,
                lookahead_days INTEGER NOT NULL DEFAULT 30,
                public_hours_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                public_hours_start TEXT NOT NULL DEFAULT '09:00',
                public_hours_end TEXT NOT NULL DEFAULT '17:00',
                public_hours_days TEXT NOT NULL DEFAULT '1-5',
                public_hours_schedule TEXT,
                last_synced_at TIMESTAMPTZ,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)

        # NOTE: remaining google / health table creation continues below
        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_google_accounts (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                email TEXT NOT NULL,
                display_name TEXT,
                access_token TEXT,
                refresh_token TEXT,
                token_expiry TIMESTAMPTZ,
                scope TEXT,
                connected BOOLEAN NOT NULL DEFAULT TRUE,
                priority INTEGER NOT NULL DEFAULT 1,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                UNIQUE (tenant_id, email)
            );
        """)
        try:
            cur.execute("""
                CREATE INDEX IF NOT EXISTS idx_tenant_google_accounts_tenant_priority
                ON tenant_google_accounts (tenant_id, priority)
                WHERE connected = TRUE
            """)
        except Exception:
            conn.rollback()

        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_google_workspace_account (
                account_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                booking_calendar_id TEXT NOT NULL DEFAULT 'primary',
                conflict_calendar_ids TEXT NOT NULL DEFAULT '["primary"]',
                synced_timezone TEXT,
                calendar_list_json TEXT,
                meeting_duration_min INTEGER NOT NULL DEFAULT 60,
                buffer_before_min INTEGER NOT NULL DEFAULT 0,
                buffer_after_min INTEGER NOT NULL DEFAULT 0,
                min_notice_min INTEGER NOT NULL DEFAULT 120,
                lookahead_days INTEGER NOT NULL DEFAULT 30,
                public_hours_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                public_hours_start TEXT NOT NULL DEFAULT '09:00',
                public_hours_end TEXT NOT NULL DEFAULT '17:00',
                public_hours_days TEXT NOT NULL DEFAULT '1-5',
                public_hours_schedule TEXT,
                last_synced_at TIMESTAMPTZ,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)
        try:
            cur.execute("""
                CREATE INDEX IF NOT EXISTS idx_workspace_account_tenant
                ON tenant_google_workspace_account (tenant_id)
            """)
        except Exception:
            conn.rollback()

        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_health_checks (
                id BIGSERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                source TEXT NOT NULL,
                status TEXT NOT NULL,
                latency_ms INTEGER,
                error_class TEXT,
                error_detail TEXT,
                http_status INTEGER,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)
        try:
            cur.execute("""
                CREATE INDEX IF NOT EXISTS idx_tenant_health_checks_tenant_created
                ON tenant_health_checks (tenant_id, created_at DESC)
            """)
            cur.execute("""
                CREATE INDEX IF NOT EXISTS idx_tenant_health_checks_created
                ON tenant_health_checks (created_at DESC)
            """)
        except Exception:
            conn.rollback()

        cur.execute("""
            CREATE TABLE IF NOT EXISTS tenant_health_snapshots (
                tenant_id TEXT PRIMARY KEY,
                overall_status TEXT NOT NULL,
                primary_reason TEXT,
                p95_latency_ms INTEGER,
                error_rate DOUBLE PRECISION,
                last_ok_at TIMESTAMPTZ,
                last_error_at TIMESTAMPTZ,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)
        try:
            cur.execute("""
                CREATE INDEX IF NOT EXISTS idx_tenant_health_snapshots_status
                ON tenant_health_snapshots (overall_status)
            """)
        except Exception:
            conn.rollback()

        conn.commit()

        try:
            from services.google_accounts import migrate_legacy_google_accounts
            migrate_legacy_google_accounts()
        except Exception as mig_err:
            logger.warning("google_accounts migration skipped: %s", mig_err)
    except Exception as e:
        logger.error("Failed to initialize database tables: %s", e)
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        if conn is not None:
            release_connection(conn)

_db_pool = None

import os as _os
import threading as _threading

_pool_lock = _threading.Lock()
_DB_POOL_MIN = int(_os.getenv("DB_POOL_MIN", "2"))
_DB_POOL_MAX = int(_os.getenv("DB_POOL_MAX", "20"))
_GETCONN_TIMEOUT_S = float(_os.getenv("DB_GETCONN_TIMEOUT", "15"))


def _getconn_waiting(timeout_s: float = _GETCONN_TIMEOUT_S) -> Any:
    """getconn that waits briefly when the pool is momentarily exhausted."""
    import time as _time
    deadline = _time.monotonic() + timeout_s
    while True:
        try:
            return _db_pool.getconn()
        except Exception as e:
            if "exhausted" not in str(e).lower() or _time.monotonic() >= deadline:
                raise
            _time.sleep(0.05)


def get_connection() -> Any:
    """
    Return a DB connection from the connection pool.
    Initializes the pool on the first call (thread-safe).
    """
    global _db_pool

    if _db_pool is None:
        with _pool_lock:
            if _db_pool is None:
                database_url = settings.DATABASE_URL
                if not database_url:
                    logger.error("Database connection failed: Missing DATABASE_URL.")
                    raise ValueError("Missing DATABASE_URL in environment configuration.")

                masked_url = _mask_db_url(database_url)
                logger.info("Initializing connection pool to: %s", masked_url)

                try:
                    import psycopg2  # type: ignore
                    from psycopg2 import pool
                except ImportError as e:
                    logger.error("psycopg2 driver not installed.")
                    raise RuntimeError("Import error: psycopg2 driver is required.") from e

                try:
                    # connect_timeout is critical: without it, a bad/slow Supabase
                    # route hangs uvicorn startup forever and /health never responds.
                    # ThreadedConnectionPool because connections are checked out
                    # from worker threads as well as the main event loop.
                    _db_pool = pool.ThreadedConnectionPool(
                        _DB_POOL_MIN,
                        _DB_POOL_MAX,
                        database_url,
                        connect_timeout=10,
                        keepalives=1,
                        keepalives_idle=30,
                        keepalives_interval=10,
                        keepalives_count=5,
                    )
                    if not _db_pool:
                        raise RuntimeError("Failed to create ThreadedConnectionPool.")
                    # Keep idle connections up to max instead of closing them
                    # on putconn (psycopg2 closes anything above minconn,
                    # which causes constant reconnect churn under load).
                    _db_pool.minconn = _DB_POOL_MAX
                    logger.info(
                        "Connection pool ready (min=%d, max=%d)",
                        _DB_POOL_MIN, _DB_POOL_MAX,
                    )
                except Exception as e:
                    logger.error("Connection pool creation failed for %s. Exception: %s", masked_url, e)
                    raise RuntimeError(f"Pool creation failure: {e}") from e

    try:
        import psycopg2
        for attempt in range(5):
            conn = _getconn_waiting()
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
                return conn
            except (psycopg2.OperationalError, psycopg2.InterfaceError) as e:
                logger.warning(f"Stale DB connection detected (attempt {attempt + 1}/5), discarding... {e}")
                try:
                    _db_pool.putconn(conn, close=True)
                except Exception:
                    pass
        conn = _getconn_waiting()
        return conn
    except Exception as e:
        logger.error("Failed to get connection from pool. Exception: %s", e)
        raise RuntimeError(f"Connection pool getconn failure: {e}") from e

def release_connection(conn: Any) -> None:
    """
    Return a DB connection back to the connection pool.
    Rolls back any open transaction and drops dead connections.
    """
    global _db_pool
    if _db_pool is not None and conn is not None:
        try:
            if getattr(conn, 'closed', 0) != 0:
                _db_pool.putconn(conn, close=True)
                return
            try:
                import psycopg2.extensions as _ext  # type: ignore
                if conn.get_transaction_status() != _ext.TRANSACTION_STATUS_IDLE:
                    conn.rollback()
            except Exception:
                _db_pool.putconn(conn, close=True)
                return
            _db_pool.putconn(conn)
        except Exception as e:
            logger.warning("Failed to release connection to pool: %s", e)
            try:
                conn.close()
            except Exception:
                pass

async def get_db_connection() -> Any:
    """Return an asyncpg connection for async router/database operations."""
    database_url = settings.DATABASE_URL
    if not database_url:
        logger.error("Database connection failed: Missing DATABASE_URL.")
        raise ValueError("Missing DATABASE_URL in environment configuration.")

    try:
        import asyncpg  # type: ignore
    except ImportError as e:
        logger.error("asyncpg driver not installed.")
        raise RuntimeError("Import error: asyncpg driver is required.") from e

    try:
        return await asyncpg.connect(database_url, statement_cache_size=0)
    except Exception as e:
        masked_url = _mask_db_url(database_url)
        logger.error("Async DB connection failed for %s. Exception: %s", masked_url, e)
        raise RuntimeError(f"Async connection failure: {e}") from e
