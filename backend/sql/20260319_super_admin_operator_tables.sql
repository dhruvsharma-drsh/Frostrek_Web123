-- ============================================================================
-- Frosty AI Super Admin / Operator additive migration (production-safe)
-- Date: 2026-03-19
--
-- Goals:
-- - Create ONLY missing super-admin/operator tables
-- - Avoid replacing or dropping existing live app tables
-- - Use IF NOT EXISTS everywhere possible
-- - Enable RLS and apply admin-only policies
-- - Add safe tenant-column ALTER logic without assuming tenant FK table
--
-- Notes:
-- - This migration intentionally avoids foreign keys to tenant source tables
--   because tenant table naming may vary by environment.
-- - tenant_id columns are nullable UUID with comments to revisit FK after schema
--   confirmation.
-- ============================================================================

begin;

-- --------------------------------------------------------------------------
-- 0) Prerequisites
-- --------------------------------------------------------------------------
create extension if not exists pgcrypto;

-- --------------------------------------------------------------------------
-- 1) Utility functions for timestamps and policy checks
-- --------------------------------------------------------------------------

-- Generic updated_at trigger function
create or replace function public.set_row_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

comment on function public.set_row_updated_at() is
'Updates updated_at on row changes for admin/operator tables.';

-- --------------------------------------------------------------------------
-- 2) Core admin table
-- --------------------------------------------------------------------------

create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null,
  email text not null,
  full_name text,
  role text not null default 'admin'
    check (role in ('super_admin', 'admin', 'operator', 'observer')),
  status text not null default 'active'
    check (status in ('active', 'inactive', 'suspended', 'disabled')),
  last_sign_in_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (auth_user_id),
  unique (email)
);

comment on table public.admin_users is
'Authorized super-admin/operator users for dashboard access and privileged actions.';
comment on column public.admin_users.auth_user_id is
'References auth.users.id logically; FK omitted for portability and auth schema safety.';

create index if not exists idx_admin_users_role_status on public.admin_users(role, status);
create index if not exists idx_admin_users_status on public.admin_users(status);
create index if not exists idx_admin_users_created_at on public.admin_users(created_at desc);

create trigger trg_admin_users_updated_at
before update on public.admin_users
for each row execute function public.set_row_updated_at();

-- Check whether a user is an active admin (admin/super_admin/operator)
-- SECURITY DEFINER is used so policy checks do not recurse on admin_users RLS.
create or replace function public.is_active_admin_user(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_users au
    where au.auth_user_id = _uid
      and au.status = 'active'
      and au.role in ('super_admin', 'admin', 'operator')
  );
$$;

comment on function public.is_active_admin_user(uuid) is
'RLS helper: true when auth.uid() belongs to an active admin/operator account.';

-- Check whether a user is an active super admin
create or replace function public.is_super_admin_user(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_users au
    where au.auth_user_id = _uid
      and au.status = 'active'
      and au.role = 'super_admin'
  );
$$;

comment on function public.is_super_admin_user(uuid) is
'RLS helper: true when auth.uid() belongs to an active super admin account.';

grant execute on function public.is_active_admin_user(uuid) to authenticated;
grant execute on function public.is_super_admin_user(uuid) to authenticated;

alter table public.admin_users enable row level security;

-- Admin users can be viewed by active admins.
drop policy if exists admin_users_select_active_admins on public.admin_users;
create policy admin_users_select_active_admins
on public.admin_users
for select
to authenticated
using (public.is_active_admin_user(auth.uid()));

-- Admin user writes are restricted to super admins.
drop policy if exists admin_users_insert_super_admin on public.admin_users;
create policy admin_users_insert_super_admin
on public.admin_users
for insert
to authenticated
with check (public.is_super_admin_user(auth.uid()));

drop policy if exists admin_users_update_super_admin on public.admin_users;
create policy admin_users_update_super_admin
on public.admin_users
for update
to authenticated
using (public.is_super_admin_user(auth.uid()))
with check (public.is_super_admin_user(auth.uid()));

drop policy if exists admin_users_delete_super_admin on public.admin_users;
create policy admin_users_delete_super_admin
on public.admin_users
for delete
to authenticated
using (public.is_super_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 3) Admin audit logs
-- --------------------------------------------------------------------------

create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid references public.admin_users(id) on delete set null,
  tenant_id uuid,
  action text not null,
  entity_type text,
  entity_id text,
  severity text not null default 'info'
    check (severity in ('info', 'low', 'medium', 'high', 'critical')),
  ip_address inet,
  user_agent text,
  changes jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.admin_audit_logs is
'Immutable-style operational audit events for super-admin/operator actions.';
comment on column public.admin_audit_logs.tenant_id is
'Nullable UUID; tenant FK intentionally omitted until canonical tenant table is confirmed.';

create index if not exists idx_admin_audit_logs_admin_user_id on public.admin_audit_logs(admin_user_id);
create index if not exists idx_admin_audit_logs_tenant_id on public.admin_audit_logs(tenant_id);
create index if not exists idx_admin_audit_logs_created_at on public.admin_audit_logs(created_at desc);
create index if not exists idx_admin_audit_logs_action on public.admin_audit_logs(action);
create index if not exists idx_admin_audit_logs_severity on public.admin_audit_logs(severity);

create trigger trg_admin_audit_logs_updated_at
before update on public.admin_audit_logs
for each row execute function public.set_row_updated_at();

alter table public.admin_audit_logs enable row level security;

drop policy if exists admin_audit_logs_admin_only_select on public.admin_audit_logs;
create policy admin_audit_logs_admin_only_select
on public.admin_audit_logs
for select
to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists admin_audit_logs_admin_only_insert on public.admin_audit_logs;
create policy admin_audit_logs_admin_only_insert
on public.admin_audit_logs
for insert
to authenticated
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists admin_audit_logs_admin_only_update on public.admin_audit_logs;
create policy admin_audit_logs_admin_only_update
on public.admin_audit_logs
for update
to authenticated
using (public.is_active_admin_user(auth.uid()))
with check (public.is_active_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 4) Tenant flags
-- --------------------------------------------------------------------------

create table if not exists public.tenant_flags (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  flag_key text not null,
  flag_value boolean not null default true,
  reason text,
  source text,
  created_by_admin_id uuid references public.admin_users(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.tenant_flags is
'Operational flags applied to tenants for support/risk/compliance workflows.';
comment on column public.tenant_flags.tenant_id is
'Nullable UUID; FK intentionally omitted pending canonical tenant table confirmation.';

create index if not exists idx_tenant_flags_tenant_id on public.tenant_flags(tenant_id);
create index if not exists idx_tenant_flags_flag_key on public.tenant_flags(flag_key);
create index if not exists idx_tenant_flags_created_at on public.tenant_flags(created_at desc);

create trigger trg_tenant_flags_updated_at
before update on public.tenant_flags
for each row execute function public.set_row_updated_at();

alter table public.tenant_flags enable row level security;

drop policy if exists tenant_flags_admin_only_select on public.tenant_flags;
create policy tenant_flags_admin_only_select
on public.tenant_flags
for select to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists tenant_flags_admin_only_insert on public.tenant_flags;
create policy tenant_flags_admin_only_insert
on public.tenant_flags
for insert to authenticated
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists tenant_flags_admin_only_update on public.tenant_flags;
create policy tenant_flags_admin_only_update
on public.tenant_flags
for update to authenticated
using (public.is_active_admin_user(auth.uid()))
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists tenant_flags_admin_only_delete on public.tenant_flags;
create policy tenant_flags_admin_only_delete
on public.tenant_flags
for delete to authenticated
using (public.is_super_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 5) Tenant notes
-- --------------------------------------------------------------------------

create table if not exists public.tenant_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  note text not null,
  visibility text not null default 'internal'
    check (visibility in ('internal', 'restricted')),
  created_by_admin_id uuid references public.admin_users(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.tenant_notes is
'Internal notes for operator/admin collaboration on tenant accounts.';
comment on column public.tenant_notes.tenant_id is
'Nullable UUID; FK intentionally omitted pending canonical tenant table confirmation.';

create index if not exists idx_tenant_notes_tenant_id on public.tenant_notes(tenant_id);
create index if not exists idx_tenant_notes_created_by on public.tenant_notes(created_by_admin_id);
create index if not exists idx_tenant_notes_created_at on public.tenant_notes(created_at desc);

create trigger trg_tenant_notes_updated_at
before update on public.tenant_notes
for each row execute function public.set_row_updated_at();

alter table public.tenant_notes enable row level security;

drop policy if exists tenant_notes_admin_only_select on public.tenant_notes;
create policy tenant_notes_admin_only_select
on public.tenant_notes
for select to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists tenant_notes_admin_only_insert on public.tenant_notes;
create policy tenant_notes_admin_only_insert
on public.tenant_notes
for insert to authenticated
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists tenant_notes_admin_only_update on public.tenant_notes;
create policy tenant_notes_admin_only_update
on public.tenant_notes
for update to authenticated
using (public.is_active_admin_user(auth.uid()))
with check (public.is_active_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 6) Tenant tags
-- --------------------------------------------------------------------------

create table if not exists public.tenant_tags (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  tag text not null,
  color text,
  created_by_admin_id uuid references public.admin_users(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, tag)
);

comment on table public.tenant_tags is
'Tag assignments for tenant segmentation in admin dashboard workflows.';
comment on column public.tenant_tags.tenant_id is
'Nullable UUID; FK intentionally omitted pending canonical tenant table confirmation.';

create index if not exists idx_tenant_tags_tenant_id on public.tenant_tags(tenant_id);
create index if not exists idx_tenant_tags_tag on public.tenant_tags(tag);

create trigger trg_tenant_tags_updated_at
before update on public.tenant_tags
for each row execute function public.set_row_updated_at();

alter table public.tenant_tags enable row level security;

drop policy if exists tenant_tags_admin_only_select on public.tenant_tags;
create policy tenant_tags_admin_only_select
on public.tenant_tags
for select to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists tenant_tags_admin_only_insert on public.tenant_tags;
create policy tenant_tags_admin_only_insert
on public.tenant_tags
for insert to authenticated
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists tenant_tags_admin_only_update on public.tenant_tags;
create policy tenant_tags_admin_only_update
on public.tenant_tags
for update to authenticated
using (public.is_active_admin_user(auth.uid()))
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists tenant_tags_admin_only_delete on public.tenant_tags;
create policy tenant_tags_admin_only_delete
on public.tenant_tags
for delete to authenticated
using (public.is_active_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 7) Tenant status history
-- --------------------------------------------------------------------------

create table if not exists public.tenant_status_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  previous_status text,
  new_status text not null,
  reason text,
  changed_by_admin_id uuid references public.admin_users(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.tenant_status_history is
'Append-only style history of tenant status transitions and reasons.';
comment on column public.tenant_status_history.tenant_id is
'Nullable UUID; FK intentionally omitted pending canonical tenant table confirmation.';

create index if not exists idx_tenant_status_history_tenant_id on public.tenant_status_history(tenant_id);
create index if not exists idx_tenant_status_history_created_at on public.tenant_status_history(created_at desc);
create index if not exists idx_tenant_status_history_new_status on public.tenant_status_history(new_status);

create trigger trg_tenant_status_history_updated_at
before update on public.tenant_status_history
for each row execute function public.set_row_updated_at();

alter table public.tenant_status_history enable row level security;

drop policy if exists tenant_status_history_admin_only_select on public.tenant_status_history;
create policy tenant_status_history_admin_only_select
on public.tenant_status_history
for select to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists tenant_status_history_admin_only_insert on public.tenant_status_history;
create policy tenant_status_history_admin_only_insert
on public.tenant_status_history
for insert to authenticated
with check (public.is_active_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 8) Platform alerts
-- --------------------------------------------------------------------------

create table if not exists public.platform_alerts (
  id uuid primary key default gen_random_uuid(),
  alert_type text not null,
  severity text not null default 'warning'
    check (severity in ('info', 'warning', 'error', 'critical')),
  status text not null default 'open'
    check (status in ('open', 'acknowledged', 'resolved', 'dismissed')),
  title text not null,
  message text,
  tenant_id uuid,
  source text,
  resolved_by_admin_id uuid references public.admin_users(id) on delete set null,
  resolved_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.platform_alerts is
'Cross-tenant/system-wide alerts for operations, risk, and reliability events.';
comment on column public.platform_alerts.tenant_id is
'Nullable UUID; FK intentionally omitted pending canonical tenant table confirmation.';

create index if not exists idx_platform_alerts_status on public.platform_alerts(status);
create index if not exists idx_platform_alerts_severity on public.platform_alerts(severity);
create index if not exists idx_platform_alerts_created_at on public.platform_alerts(created_at desc);
create index if not exists idx_platform_alerts_tenant_id on public.platform_alerts(tenant_id);

create trigger trg_platform_alerts_updated_at
before update on public.platform_alerts
for each row execute function public.set_row_updated_at();

alter table public.platform_alerts enable row level security;

drop policy if exists platform_alerts_admin_only_select on public.platform_alerts;
create policy platform_alerts_admin_only_select
on public.platform_alerts
for select to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists platform_alerts_admin_only_insert on public.platform_alerts;
create policy platform_alerts_admin_only_insert
on public.platform_alerts
for insert to authenticated
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists platform_alerts_admin_only_update on public.platform_alerts;
create policy platform_alerts_admin_only_update
on public.platform_alerts
for update to authenticated
using (public.is_active_admin_user(auth.uid()))
with check (public.is_active_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 9) API key rotations
-- --------------------------------------------------------------------------

create table if not exists public.api_key_rotations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  key_name text not null,
  old_key_fingerprint text,
  new_key_fingerprint text,
  rotated_by_admin_id uuid references public.admin_users(id) on delete set null,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.api_key_rotations is
'Audit trail for tenant/platform API key rotation events and reasons.';
comment on column public.api_key_rotations.tenant_id is
'Nullable UUID; FK intentionally omitted pending canonical tenant table confirmation.';

create index if not exists idx_api_key_rotations_tenant_id on public.api_key_rotations(tenant_id);
create index if not exists idx_api_key_rotations_created_at on public.api_key_rotations(created_at desc);
create index if not exists idx_api_key_rotations_key_name on public.api_key_rotations(key_name);

create trigger trg_api_key_rotations_updated_at
before update on public.api_key_rotations
for each row execute function public.set_row_updated_at();

alter table public.api_key_rotations enable row level security;

drop policy if exists api_key_rotations_admin_only_select on public.api_key_rotations;
create policy api_key_rotations_admin_only_select
on public.api_key_rotations
for select to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists api_key_rotations_admin_only_insert on public.api_key_rotations;
create policy api_key_rotations_admin_only_insert
on public.api_key_rotations
for insert to authenticated
with check (public.is_active_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 10) Moderation list
-- --------------------------------------------------------------------------

create table if not exists public.moderation_list (
  id uuid primary key default gen_random_uuid(),
  list_type text not null
    check (list_type in ('allow', 'deny', 'watch')),
  entity_type text not null
    check (entity_type in ('email', 'domain', 'ip', 'tenant', 'keyword', 'user')),
  value text not null,
  reason text,
  is_active boolean not null default true,
  created_by_admin_id uuid references public.admin_users(id) on delete set null,
  expires_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (list_type, entity_type, value)
);

comment on table public.moderation_list is
'Allow/deny/watch moderation registry for platform safety enforcement.';

create index if not exists idx_moderation_list_active on public.moderation_list(is_active);
create index if not exists idx_moderation_list_type_entity on public.moderation_list(list_type, entity_type);
create index if not exists idx_moderation_list_created_at on public.moderation_list(created_at desc);

create trigger trg_moderation_list_updated_at
before update on public.moderation_list
for each row execute function public.set_row_updated_at();

alter table public.moderation_list enable row level security;

drop policy if exists moderation_list_admin_only_select on public.moderation_list;
create policy moderation_list_admin_only_select
on public.moderation_list
for select to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists moderation_list_admin_only_insert on public.moderation_list;
create policy moderation_list_admin_only_insert
on public.moderation_list
for insert to authenticated
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists moderation_list_admin_only_update on public.moderation_list;
create policy moderation_list_admin_only_update
on public.moderation_list
for update to authenticated
using (public.is_active_admin_user(auth.uid()))
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists moderation_list_admin_only_delete on public.moderation_list;
create policy moderation_list_admin_only_delete
on public.moderation_list
for delete to authenticated
using (public.is_super_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 11) System settings
-- --------------------------------------------------------------------------

create table if not exists public.system_settings (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  value jsonb not null default '{}'::jsonb,
  description text,
  updated_by_admin_id uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.system_settings is
'Global platform settings consumed by super-admin dashboard and control plane.';

create index if not exists idx_system_settings_key on public.system_settings(key);
create index if not exists idx_system_settings_updated_at on public.system_settings(updated_at desc);

create trigger trg_system_settings_updated_at
before update on public.system_settings
for each row execute function public.set_row_updated_at();

alter table public.system_settings enable row level security;

drop policy if exists system_settings_admin_only_select on public.system_settings;
create policy system_settings_admin_only_select
on public.system_settings
for select to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists system_settings_admin_only_insert on public.system_settings;
create policy system_settings_admin_only_insert
on public.system_settings
for insert to authenticated
with check (public.is_active_admin_user(auth.uid()));

drop policy if exists system_settings_admin_only_update on public.system_settings;
create policy system_settings_admin_only_update
on public.system_settings
for update to authenticated
using (public.is_active_admin_user(auth.uid()))
with check (public.is_active_admin_user(auth.uid()));

-- --------------------------------------------------------------------------
-- 12) Admin notification preferences
-- --------------------------------------------------------------------------

create table if not exists public.admin_notification_preferences (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  email_enabled boolean not null default true,
  slack_enabled boolean not null default false,
  in_app_enabled boolean not null default true,
  critical_only boolean not null default false,
  quiet_hours jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (admin_user_id)
);

comment on table public.admin_notification_preferences is
'Per-admin preferences for alerts and notification channels.';

create index if not exists idx_admin_notification_preferences_admin_user_id
  on public.admin_notification_preferences(admin_user_id);

create trigger trg_admin_notification_preferences_updated_at
before update on public.admin_notification_preferences
for each row execute function public.set_row_updated_at();

alter table public.admin_notification_preferences enable row level security;

-- Admins can read all preferences; writes are either own-row or super-admin.
drop policy if exists admin_notification_preferences_admin_only_select on public.admin_notification_preferences;
create policy admin_notification_preferences_admin_only_select
on public.admin_notification_preferences
for select to authenticated
using (public.is_active_admin_user(auth.uid()));

drop policy if exists admin_notification_preferences_insert_admin_only on public.admin_notification_preferences;
create policy admin_notification_preferences_insert_admin_only
on public.admin_notification_preferences
for insert to authenticated
with check (
  public.is_super_admin_user(auth.uid())
  or exists (
    select 1
    from public.admin_users au
    where au.id = admin_user_id
      and au.auth_user_id = auth.uid()
  )
);

drop policy if exists admin_notification_preferences_update_admin_or_self on public.admin_notification_preferences;
create policy admin_notification_preferences_update_admin_or_self
on public.admin_notification_preferences
for update to authenticated
using (
  public.is_super_admin_user(auth.uid())
  or exists (
    select 1
    from public.admin_users au
    where au.id = admin_user_id
      and au.auth_user_id = auth.uid()
  )
)
with check (
  public.is_super_admin_user(auth.uid())
  or exists (
    select 1
    from public.admin_users au
    where au.id = admin_user_id
      and au.auth_user_id = auth.uid()
  )
);

-- --------------------------------------------------------------------------
-- 13) Safe tenant column additions (no destructive changes)
-- --------------------------------------------------------------------------
-- We do not assume the canonical tenant table name. This block scans likely
-- tenant table names and applies ALTER TABLE ... ADD COLUMN IF NOT EXISTS.
--
-- Candidate tenant tables:
-- - public.tenants
-- - public.organizations
-- - public.accounts
-- - public.workspaces
-- --------------------------------------------------------------------------

do $$
declare
  _tenant_table text;
begin
  -- pick first existing candidate table in priority order
  select t.table_name
  into _tenant_table
  from information_schema.tables t
  where t.table_schema = 'public'
    and t.table_name in ('tenants', 'organizations', 'accounts', 'workspaces')
  order by case t.table_name
    when 'tenants' then 1
    when 'organizations' then 2
    when 'accounts' then 3
    when 'workspaces' then 4
    else 100
  end
  limit 1;

  if _tenant_table is not null then
    execute format('alter table public.%I add column if not exists is_vip boolean not null default false;', _tenant_table);
    execute format('alter table public.%I add column if not exists is_flagged boolean not null default false;', _tenant_table);
    execute format('alter table public.%I add column if not exists risk_level text;', _tenant_table);
    execute format('alter table public.%I add column if not exists suspended_at timestamptz;', _tenant_table);
    execute format('alter table public.%I add column if not exists suspended_reason text;', _tenant_table);
    execute format('alter table public.%I add column if not exists onboarding_complete boolean not null default false;', _tenant_table);
    execute format('alter table public.%I add column if not exists bot_enabled boolean not null default true;', _tenant_table);
    execute format('alter table public.%I add column if not exists last_active_at timestamptz;', _tenant_table);

    execute format('comment on column public.%I.is_vip is %L;', _tenant_table,
      'Super-admin VIP marker for priority support/escalation workflows.');
    execute format('comment on column public.%I.is_flagged is %L;', _tenant_table,
      'Flag for risk/compliance/operator follow-up.');
    execute format('comment on column public.%I.risk_level is %L;', _tenant_table,
      'Risk bucket (e.g., low/medium/high/critical) used by super-admin controls.');
    execute format('comment on column public.%I.suspended_at is %L;', _tenant_table,
      'When tenant was suspended by operator/admin action.');
    execute format('comment on column public.%I.suspended_reason is %L;', _tenant_table,
      'Reason for suspension recorded by admin/operator.');
    execute format('comment on column public.%I.onboarding_complete is %L;', _tenant_table,
      'Tracks whether tenant onboarding steps are complete.');
    execute format('comment on column public.%I.bot_enabled is %L;', _tenant_table,
      'Controls tenant bot serving state from admin panel.');
    execute format('comment on column public.%I.last_active_at is %L;', _tenant_table,
      'Last known tenant activity timestamp for ops analytics.');

    execute format('create index if not exists idx_%I_is_flagged on public.%I(is_flagged);', _tenant_table, _tenant_table);
    execute format('create index if not exists idx_%I_risk_level on public.%I(risk_level);', _tenant_table, _tenant_table);
    execute format('create index if not exists idx_%I_last_active_at on public.%I(last_active_at desc);', _tenant_table, _tenant_table);

    raise notice 'Tenant enhancement columns applied to table public.%', _tenant_table;
  else
    raise notice 'No candidate tenant table found (tenants/organizations/accounts/workspaces). Skipping tenant ALTERs safely.';
  end if;
end
$$;

commit;

-- ============================================================================
-- 14) Verification SQL (run after migration)
-- ============================================================================

-- Verify tables exist
select
  to_regclass('public.admin_users') as admin_users,
  to_regclass('public.admin_audit_logs') as admin_audit_logs,
  to_regclass('public.tenant_flags') as tenant_flags,
  to_regclass('public.tenant_notes') as tenant_notes,
  to_regclass('public.tenant_tags') as tenant_tags,
  to_regclass('public.tenant_status_history') as tenant_status_history,
  to_regclass('public.platform_alerts') as platform_alerts,
  to_regclass('public.api_key_rotations') as api_key_rotations,
  to_regclass('public.moderation_list') as moderation_list,
  to_regclass('public.system_settings') as system_settings,
  to_regclass('public.admin_notification_preferences') as admin_notification_preferences;

-- Verify RLS is enabled
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in (
    'admin_users',
    'admin_audit_logs',
    'tenant_flags',
    'tenant_notes',
    'tenant_tags',
    'tenant_status_history',
    'platform_alerts',
    'api_key_rotations',
    'moderation_list',
    'system_settings',
    'admin_notification_preferences'
  )
order by c.relname;

-- Verify policies
select
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd
from pg_policies
where schemaname = 'public'
  and tablename in (
    'admin_users',
    'admin_audit_logs',
    'tenant_flags',
    'tenant_notes',
    'tenant_tags',
    'tenant_status_history',
    'platform_alerts',
    'api_key_rotations',
    'moderation_list',
    'system_settings',
    'admin_notification_preferences'
  )
order by tablename, policyname;

-- Verify expected tenant columns (only if tenant table exists)
select
  table_name,
  column_name,
  data_type,
  is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in ('tenants', 'organizations', 'accounts', 'workspaces')
  and column_name in (
    'is_vip',
    'is_flagged',
    'risk_level',
    'suspended_at',
    'suspended_reason',
    'onboarding_complete',
    'bot_enabled',
    'last_active_at'
  )
order by table_name, column_name;

-- ============================================================================
-- 15) Bootstrap SQL: insert first admin user (after you know auth.users.id)
-- ============================================================================
-- Replace placeholders before executing.
-- This should be run by a privileged role (SQL editor / service role),
-- especially before the first admin exists.

-- Example:
-- select id, email from auth.users order by created_at desc limit 20;

insert into public.admin_users (
  auth_user_id,
  email,
  full_name,
  role,
  status,
  metadata
)
values (
  '00000000-0000-0000-0000-000000000000'::uuid, -- replace with auth.users.id
  'admin@yourcompany.com',                      -- replace with admin email
  'First Super Admin',                          -- replace with name
  'super_admin',
  'active',
  jsonb_build_object('bootstrap', true)
)
on conflict (auth_user_id)
do update set
  email = excluded.email,
  full_name = excluded.full_name,
  role = excluded.role,
  status = excluded.status,
  updated_at = now()
returning *;
