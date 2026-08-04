-- ============================================================================
-- Frosty AI: Realtime publication + first super admin bootstrap (production-safe)
-- Date: 2026-03-19
--
-- What this script does:
-- 1) Adds selected public tables to supabase_realtime publication if they exist.
-- 2) Provides verification queries for realtime publication state.
-- 3) Provides safe SQL workflow to bootstrap first super admin access.
-- 4) Provides focused debug queries for login/access failures.
--
-- Safety notes:
-- - No table drops, no destructive DDL.
-- - Publication updates are conditional and idempotent.
-- - admin_users upsert is idempotent.
-- - Auth user creation is intentionally guidance-first (dashboard/API preferred).
-- ============================================================================

begin;

-- --------------------------------------------------------------------------
-- A) Enable realtime publication for target tables, only when they exist
-- --------------------------------------------------------------------------
-- Target list requested:
-- tenants, users, credit_transactions, transactions, conversations,
-- conversation_state, messages, leads, platform_alerts, tenant_flags,
-- tenant_status_history, admin_audit_logs
--
-- Defensive note:
-- - In many Supabase setups, user identity is in auth.users (not public.users).
--   Realtime publication can only include base tables in a schema; auth.users is
--   typically not subscribed directly by dashboard clients. We therefore target
--   public.users if present and skip otherwise.
-- - credit_transactions and conversation_state are environment-dependent names.
--   If absent, they are skipped safely.

do $$
declare
  _publication_name constant text := 'supabase_realtime';
  _schema_name constant text := 'public';
  _table_name text;
  _target_tables constant text[] := array[
    'tenants',
    'users',
    'credit_transactions',
    'transactions',
    'conversations',
    'conversation_state',
    'messages',
    'leads',
    'platform_alerts',
    'tenant_flags',
    'tenant_status_history',
    'admin_audit_logs'
  ];
  _publication_exists boolean;
begin
  select exists(
    select 1
    from pg_publication p
    where p.pubname = _publication_name
  )
  into _publication_exists;

  if not _publication_exists then
    raise warning 'Publication % does not exist. Skipping realtime table additions.', _publication_name;
    return;
  end if;

  foreach _table_name in array _target_tables loop
    if to_regclass(format('%I.%I', _schema_name, _table_name)) is null then
      raise notice 'Skipping %.% (table does not exist).', _schema_name, _table_name;
      continue;
    end if;

    begin
      execute format(
        'alter publication %I add table %I.%I',
        _publication_name,
        _schema_name,
        _table_name
      );
      raise notice 'Added %.% to publication %.', _schema_name, _table_name, _publication_name;
    exception
      when duplicate_object then
        raise notice 'Already present in publication: %.%', _schema_name, _table_name;
      when undefined_table then
        raise notice 'Table disappeared during migration window: %.%', _schema_name, _table_name;
    end;
  end loop;
end
$$;

commit;

-- --------------------------------------------------------------------------
-- B) Verification query: table existence + realtime publication membership
-- --------------------------------------------------------------------------
with targets(table_name) as (
  values
    ('tenants'),
    ('users'),
    ('credit_transactions'),
    ('transactions'),
    ('conversations'),
    ('conversation_state'),
    ('messages'),
    ('leads'),
    ('platform_alerts'),
    ('tenant_flags'),
    ('tenant_status_history'),
    ('admin_audit_logs')
)
select
  t.table_name,
  (to_regclass('public.' || t.table_name) is not null) as exists_in_public,
  exists (
    select 1
    from pg_publication_tables ppt
    where ppt.pubname = 'supabase_realtime'
      and ppt.schemaname = 'public'
      and ppt.tablename = t.table_name
  ) as in_supabase_realtime
from targets t
order by t.table_name;

-- Optional deep check:
-- select *
-- from pg_publication_tables
-- where pubname = 'supabase_realtime'
--   and schemaname = 'public'
-- order by tablename;


-- ============================================================================
-- C) First super admin setup (exact SQL + safe workflow)
-- ============================================================================
-- Replace with the real admin email before running:
--   admin@yourcompany.com

-- 1) Find auth user by email
select
  u.id,
  u.email,
  u.email_confirmed_at,
  u.created_at,
  u.last_sign_in_at,
  u.raw_user_meta_data
from auth.users u
where lower(u.email) = lower('admin@yourcompany.com')
limit 1;

-- 2) Create auth user if needed (recommended guidance)
-- Preferred production path:
-- - Supabase Dashboard -> Authentication -> Users -> Invite user (or Create user)
-- - Then re-run step (1) to confirm the auth.users row exists.
--
-- Why not raw SQL insert into auth.users:
-- - Direct inserts can break auth invariants (password hashing, confirmation state,
--   provider metadata, auth triggers).
-- - Dashboard/API guarantees correct auth lifecycle behavior.
--
-- If you must automate creation, do it via service-role Admin API from a trusted
-- backend script, not from ad-hoc SQL.

-- 3) Insert/update admin_users as super_admin (idempotent)
with target_auth_user as (
  select u.id, u.email
  from auth.users u
  where lower(u.email) = lower('admin@yourcompany.com')
  limit 1
)
insert into public.admin_users (
  auth_user_id,
  email,
  full_name,
  role,
  status,
  metadata
)
select
  tau.id,
  tau.email,
  'First Super Admin',
  'super_admin',
  'active',
  jsonb_build_object(
    'bootstrap', true,
    'bootstrap_source', 'sql_editor',
    'bootstrap_at', now()
  )
from target_auth_user tau
on conflict (auth_user_id)
do update set
  email = excluded.email,
  role = 'super_admin',
  status = 'active',
  updated_at = now();

-- 4) Verify super_admin access assignment
select
  au.id as admin_user_row_id,
  au.auth_user_id,
  au.email,
  au.role,
  au.status,
  au.created_at,
  au.updated_at,
  case
    when au.role = 'super_admin' and au.status = 'active' then true
    else false
  end as has_super_admin_access
from public.admin_users au
where lower(au.email) = lower('admin@yourcompany.com')
order by au.created_at desc
limit 1;

-- ============================================================================
-- D) Login/access failure debug queries
-- ============================================================================

-- D1) auth.users check
select
  u.id,
  u.email,
  u.email_confirmed_at,
  u.last_sign_in_at,
  u.created_at,
  u.banned_until,
  u.deleted_at
from auth.users u
where lower(u.email) = lower('admin@yourcompany.com');

-- D2) admin_users check
select
  au.id,
  au.auth_user_id,
  au.email,
  au.role,
  au.status,
  au.last_sign_in_at,
  au.created_at,
  au.updated_at,
  au.metadata
from public.admin_users au
where lower(au.email) = lower('admin@yourcompany.com')
   or au.auth_user_id in (
     select u.id
     from auth.users u
     where lower(u.email) = lower('admin@yourcompany.com')
   )
order by au.created_at desc;

-- D3) role/status mismatch check (explicit)
select
  u.email as auth_email,
  u.id as auth_user_id,
  au.email as admin_email,
  au.auth_user_id as admin_auth_user_id,
  au.role,
  au.status,
  case
    when au.id is null then 'MISSING_ADMIN_USERS_ROW'
    when au.role <> 'super_admin' then 'ROLE_NOT_SUPER_ADMIN'
    when au.status <> 'active' then 'ADMIN_NOT_ACTIVE'
    when au.auth_user_id <> u.id then 'AUTH_ID_MISMATCH'
    else 'OK'
  end as access_diagnosis
from auth.users u
left join public.admin_users au
  on au.auth_user_id = u.id
where lower(u.email) = lower('admin@yourcompany.com');

-- D4) quick helper check for your existing RLS helper function
-- (expected true for a healthy first super admin)
select
  u.email,
  public.is_super_admin_user(u.id) as is_super_admin_by_helper,
  public.is_active_admin_user(u.id) as is_active_admin_by_helper
from auth.users u
where lower(u.email) = lower('admin@yourcompany.com')
limit 1;


-- ============================================================================
-- E) Frontend realtime hook to table mapping notes
-- ============================================================================
-- Current hook wiring in frosty-super-admin:
-- - useRealtimeTenants            -> public.tenants
-- - useRealtimeAlerts             -> public.alerts
-- - useRealtimeConversation       -> public.messages (filter: conversation_id)
-- - useRealtimeMetrics (optional) -> default targets: public.tenant_stats,
--                                    public.system_health, public.alerts
--                                    (currently only active when onRefreshMetrics is passed)
--
-- Requested publication tables and present hook coverage:
-- - tenants               : actively used by useRealtimeTenants
-- - users                 : no current direct realtime hook (auth context uses auth/session)
-- - credit_transactions   : no current direct realtime hook
-- - transactions          : no current direct realtime hook
-- - conversations         : no current direct realtime hook
-- - conversation_state    : no current direct realtime hook
-- - messages              : actively used by useRealtimeConversation
-- - leads                 : no current direct realtime hook
-- - platform_alerts       : no current direct realtime hook (app currently listens to alerts)
-- - tenant_flags          : no current direct realtime hook
-- - tenant_status_history : no current direct realtime hook
-- - admin_audit_logs      : no current direct realtime hook
--
-- TODO:
-- - If moderation should stream operator alerts from platform_alerts rather than alerts,
--   point useRealtimeAlerts to platform_alerts (or dual-subscribe and normalize).
-- - If billing page should auto-refresh on transactions/credit_transactions changes,
--   pass metricsTargets and onRefreshMetrics in RealtimeProvider or add page-local hooks.
-- ============================================================================
