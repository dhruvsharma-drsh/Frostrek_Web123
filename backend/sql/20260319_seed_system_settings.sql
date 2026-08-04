-- ============================================================================
-- Frosty AI: Seed essential system_settings for Super Admin
-- Date: 2026-03-19
--
-- Assumes table public.system_settings exists with:
-- - key text unique
-- - value jsonb
-- ============================================================================

begin;

insert into public.system_settings (key, value, description)
values
  (
    'maintenance_mode',
    jsonb_build_object('enabled', false, 'banner', ''),
    'Platform maintenance mode flag and optional banner message.'
  ),
  (
    'low_credit_threshold',
    jsonb_build_object('value', 1000),
    'Default low credit threshold used for account risk/alerting.'
  ),
  (
    'inactive_days_threshold',
    jsonb_build_object('value', 30),
    'Number of days without activity before tenant is considered inactive.'
  ),
  (
    'burn_rate_spike_multiplier',
    jsonb_build_object('value', 3),
    'Spike detector multiplier against baseline burn rate.'
  ),
  (
    'max_tokens_per_conversation',
    jsonb_build_object('value', 120000),
    'Default max token allowance per conversation/session.'
  ),
  (
    'default_rate_limit',
    jsonb_build_object('requests_per_minute', 60),
    'Default API/request rate limit for tenant workloads.'
  ),
  (
    'default_currency',
    jsonb_build_object('code', 'USD'),
    'Default billing/reporting currency.'
  ),
  (
    'default_timezone',
    jsonb_build_object('name', 'UTC'),
    'Default timezone for server-side reporting and dashboards.'
  ),
  (
    'support_email',
    jsonb_build_object('address', 'support@frosty.ai'),
    'Primary support contact shown to operators/tenants.'
  )
on conflict (key) do nothing;

commit;

-- Verification: current seeded settings snapshot
select
  key,
  value,
  description,
  updated_at,
  created_at
from public.system_settings
where key in (
  'maintenance_mode',
  'low_credit_threshold',
  'inactive_days_threshold',
  'burn_rate_spike_multiplier',
  'max_tokens_per_conversation',
  'default_rate_limit',
  'default_currency',
  'default_timezone',
  'support_email'
)
order by key;
