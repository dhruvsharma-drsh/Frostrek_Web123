-- ============================================================================
-- Frosty AI: Moderation support (production-safe additive migration)
-- Date: 2026-03-19
--
-- Goal:
-- - Ensure moderation_list exists and supports blacklist/whitelist entries.
-- - Create abuse_reports if missing for moderation incident tracking.
-- - Add indexes, RLS, and admin-only access policies.
--
-- Safety:
-- - No destructive DDL.
-- - Uses IF NOT EXISTS and additive ALTER TABLE statements.
-- - Policy creation is idempotent.
-- ============================================================================

begin;

create extension if not exists pgcrypto;

-- --------------------------------------------------------------------------
-- 0) Utility function for updated_at triggers
-- --------------------------------------------------------------------------
create or replace function public.set_row_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- --------------------------------------------------------------------------
-- 1) moderation_list (create if missing + ensure required capability columns)
-- --------------------------------------------------------------------------
create table if not exists public.moderation_list (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  list_mode text not null default 'blacklist',
  entry_type text not null default 'email',
  entry_value text not null,
  severity text not null default 'medium',
  status text not null default 'active',
  reason text,
  description text,
  assigned_admin_id uuid,
  resolution_notes text,
  resolved_at timestamptz,
  expires_at timestamptz,
  created_by_admin_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.moderation_list is
'Moderation registry for blacklist/whitelist/watchlist entries across email/domain/ip/tenant and related entities.';

comment on column public.moderation_list.list_mode is
'Canonical mode: blacklist, whitelist, or watchlist. Backfilled from legacy list_type when present.';

comment on column public.moderation_list.entry_type is
'Expected values include email, domain, ip, tenant. Additional values may be used for forward compatibility.';

comment on column public.moderation_list.entry_value is
'Normalized value for moderation decision (for example: email, domain, IP address, tenant id/slug).';

do $$
begin
  alter table public.moderation_list add column if not exists tenant_id uuid;
  alter table public.moderation_list add column if not exists list_mode text;
  alter table public.moderation_list add column if not exists entry_type text;
  alter table public.moderation_list add column if not exists entry_value text;
  alter table public.moderation_list add column if not exists severity text;
  alter table public.moderation_list add column if not exists status text;
  alter table public.moderation_list add column if not exists description text;
  alter table public.moderation_list add column if not exists assigned_admin_id uuid;
  alter table public.moderation_list add column if not exists resolution_notes text;
  alter table public.moderation_list add column if not exists resolved_at timestamptz;
  alter table public.moderation_list add column if not exists metadata jsonb default '{}'::jsonb;
  alter table public.moderation_list add column if not exists created_at timestamptz default now();
  alter table public.moderation_list add column if not exists updated_at timestamptz default now();

  -- Legacy compatibility from previous schema version:
  alter table public.moderation_list add column if not exists list_type text;
  alter table public.moderation_list add column if not exists entity_type text;
  alter table public.moderation_list add column if not exists value text;
  alter table public.moderation_list add column if not exists is_active boolean default true;

  -- Backfill canonical columns from legacy naming where possible.
  update public.moderation_list
  set list_mode = case
      when lower(coalesce(list_mode, '')) in ('blacklist', 'whitelist', 'watchlist') then list_mode
      when lower(coalesce(list_type, '')) = 'deny' then 'blacklist'
      when lower(coalesce(list_type, '')) = 'allow' then 'whitelist'
      when lower(coalesce(list_type, '')) = 'watch' then 'watchlist'
      else 'blacklist'
    end
  where list_mode is null
     or lower(coalesce(list_mode, '')) not in ('blacklist', 'whitelist', 'watchlist');

  update public.moderation_list
  set entry_type = case
      when lower(coalesce(entry_type, '')) in ('email', 'domain', 'ip', 'tenant') then entry_type
      when lower(coalesce(entity_type, '')) in ('email', 'domain', 'ip', 'tenant') then lower(entity_type)
      else coalesce(nullif(lower(entry_type), ''), 'email')
    end
  where entry_type is null
     or trim(coalesce(entry_type, '')) = '';

  update public.moderation_list
  set entry_value = coalesce(nullif(entry_value, ''), value)
  where entry_value is null
     or trim(coalesce(entry_value, '')) = '';

  update public.moderation_list
  set severity = coalesce(nullif(lower(severity), ''), 'medium')
  where severity is null
     or trim(coalesce(severity, '')) = '';

  update public.moderation_list
  set status = case
      when lower(coalesce(status, '')) in ('active', 'inactive', 'resolved', 'archived') then lower(status)
      when is_active is true then 'active'
      when is_active is false then 'inactive'
      else 'active'
    end
  where status is null
     or trim(coalesce(status, '')) = '';

  update public.moderation_list
  set metadata = coalesce(metadata, '{}'::jsonb)
  where metadata is null;

  update public.moderation_list
  set created_at = coalesce(created_at, now())
  where created_at is null;

  update public.moderation_list
  set updated_at = coalesce(updated_at, created_at, now())
  where updated_at is null;
end
$$;

-- Indexes for moderation lookup and operations
create index if not exists idx_moderation_list_tenant_id on public.moderation_list(tenant_id);
create index if not exists idx_moderation_list_mode on public.moderation_list(list_mode);
create index if not exists idx_moderation_list_entry_type on public.moderation_list(entry_type);
create index if not exists idx_moderation_list_status on public.moderation_list(status);
create index if not exists idx_moderation_list_severity on public.moderation_list(severity);
create index if not exists idx_moderation_list_created_at_desc on public.moderation_list(created_at desc);
create index if not exists idx_moderation_list_entry_value_lower on public.moderation_list(lower(entry_value));

-- Best-effort uniqueness in canonical fields (prevents accidental duplicates).
create unique index if not exists idx_moderation_list_unique_canonical
  on public.moderation_list(list_mode, entry_type, lower(entry_value));

-- Ensure updated_at trigger exists once.
do $$
begin
  if not exists (
    select 1
    from pg_trigger
    where tgname = 'trg_moderation_list_updated_at'
      and tgrelid = 'public.moderation_list'::regclass
  ) then
    create trigger trg_moderation_list_updated_at
    before update on public.moderation_list
    for each row execute function public.set_row_updated_at();
  end if;
end
$$;

-- --------------------------------------------------------------------------
-- 2) abuse_reports (create if missing + ensure key fields)
-- --------------------------------------------------------------------------
create table if not exists public.abuse_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  report_type text not null default 'general',
  entry_type text,
  entry_value text,
  reporter_email text,
  reporter_user_id text,
  source text,
  description text,
  severity text not null default 'medium',
  status text not null default 'open',
  assigned_admin_id uuid,
  resolution_notes text,
  resolved_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.abuse_reports is
'Abuse and safety incident reports with assignment workflow and resolution tracking.';

comment on column public.abuse_reports.status is
'Typical lifecycle: open -> investigating -> actioned/resolved -> closed.';

do $$
begin
  alter table public.abuse_reports add column if not exists tenant_id uuid;
  alter table public.abuse_reports add column if not exists report_type text;
  alter table public.abuse_reports add column if not exists entry_type text;
  alter table public.abuse_reports add column if not exists entry_value text;
  alter table public.abuse_reports add column if not exists reporter_email text;
  alter table public.abuse_reports add column if not exists reporter_user_id text;
  alter table public.abuse_reports add column if not exists source text;
  alter table public.abuse_reports add column if not exists description text;
  alter table public.abuse_reports add column if not exists severity text;
  alter table public.abuse_reports add column if not exists status text;
  alter table public.abuse_reports add column if not exists assigned_admin_id uuid;
  alter table public.abuse_reports add column if not exists resolution_notes text;
  alter table public.abuse_reports add column if not exists resolved_at timestamptz;
  alter table public.abuse_reports add column if not exists metadata jsonb default '{}'::jsonb;
  alter table public.abuse_reports add column if not exists created_at timestamptz default now();
  alter table public.abuse_reports add column if not exists updated_at timestamptz default now();

  update public.abuse_reports
  set severity = coalesce(nullif(lower(severity), ''), 'medium')
  where severity is null
     or trim(coalesce(severity, '')) = '';

  update public.abuse_reports
  set status = coalesce(nullif(lower(status), ''), 'open')
  where status is null
     or trim(coalesce(status, '')) = '';

  update public.abuse_reports
  set report_type = coalesce(nullif(lower(report_type), ''), 'general')
  where report_type is null
     or trim(coalesce(report_type, '')) = '';

  update public.abuse_reports
  set metadata = coalesce(metadata, '{}'::jsonb)
  where metadata is null;

  update public.abuse_reports
  set created_at = coalesce(created_at, now())
  where created_at is null;

  update public.abuse_reports
  set updated_at = coalesce(updated_at, created_at, now())
  where updated_at is null;
end
$$;

create index if not exists idx_abuse_reports_tenant_id on public.abuse_reports(tenant_id);
create index if not exists idx_abuse_reports_created_at_desc on public.abuse_reports(created_at desc);
create index if not exists idx_abuse_reports_report_type on public.abuse_reports(report_type);
create index if not exists idx_abuse_reports_status on public.abuse_reports(status);
create index if not exists idx_abuse_reports_severity on public.abuse_reports(severity);
create index if not exists idx_abuse_reports_assigned_admin on public.abuse_reports(assigned_admin_id);
create index if not exists idx_abuse_reports_entry_type_value on public.abuse_reports(entry_type, entry_value);

-- Ensure updated_at trigger exists once.
do $$
begin
  if not exists (
    select 1
    from pg_trigger
    where tgname = 'trg_abuse_reports_updated_at'
      and tgrelid = 'public.abuse_reports'::regclass
  ) then
    create trigger trg_abuse_reports_updated_at
    before update on public.abuse_reports
    for each row execute function public.set_row_updated_at();
  end if;
end
$$;

-- --------------------------------------------------------------------------
-- 3) RLS + admin-only access policies
-- --------------------------------------------------------------------------
do $$
declare
  _has_admin_helper boolean;
begin
  select to_regprocedure('public.is_active_admin_user(uuid)') is not null
  into _has_admin_helper;

  alter table public.moderation_list enable row level security;
  alter table public.abuse_reports enable row level security;

  -- moderation_list policies
  drop policy if exists moderation_list_admin_only_select on public.moderation_list;
  drop policy if exists moderation_list_admin_only_insert on public.moderation_list;
  drop policy if exists moderation_list_admin_only_update on public.moderation_list;
  drop policy if exists moderation_list_admin_only_delete on public.moderation_list;

  -- abuse_reports policies
  drop policy if exists abuse_reports_admin_only_select on public.abuse_reports;
  drop policy if exists abuse_reports_admin_only_insert on public.abuse_reports;
  drop policy if exists abuse_reports_admin_only_update on public.abuse_reports;
  drop policy if exists abuse_reports_admin_only_delete on public.abuse_reports;

  if _has_admin_helper then
    create policy moderation_list_admin_only_select
    on public.moderation_list
    for select to authenticated
    using (public.is_active_admin_user(auth.uid()));

    create policy moderation_list_admin_only_insert
    on public.moderation_list
    for insert to authenticated
    with check (public.is_active_admin_user(auth.uid()));

    create policy moderation_list_admin_only_update
    on public.moderation_list
    for update to authenticated
    using (public.is_active_admin_user(auth.uid()))
    with check (public.is_active_admin_user(auth.uid()));

    create policy moderation_list_admin_only_delete
    on public.moderation_list
    for delete to authenticated
    using (public.is_active_admin_user(auth.uid()));

    create policy abuse_reports_admin_only_select
    on public.abuse_reports
    for select to authenticated
    using (public.is_active_admin_user(auth.uid()));

    create policy abuse_reports_admin_only_insert
    on public.abuse_reports
    for insert to authenticated
    with check (public.is_active_admin_user(auth.uid()));

    create policy abuse_reports_admin_only_update
    on public.abuse_reports
    for update to authenticated
    using (public.is_active_admin_user(auth.uid()))
    with check (public.is_active_admin_user(auth.uid()));

    create policy abuse_reports_admin_only_delete
    on public.abuse_reports
    for delete to authenticated
    using (public.is_active_admin_user(auth.uid()));
  else
    -- Safe fallback: deny all access through policies when helper is unavailable.
    create policy moderation_list_admin_only_select
    on public.moderation_list
    for select to authenticated
    using (false);

    create policy moderation_list_admin_only_insert
    on public.moderation_list
    for insert to authenticated
    with check (false);

    create policy moderation_list_admin_only_update
    on public.moderation_list
    for update to authenticated
    using (false)
    with check (false);

    create policy moderation_list_admin_only_delete
    on public.moderation_list
    for delete to authenticated
    using (false);

    create policy abuse_reports_admin_only_select
    on public.abuse_reports
    for select to authenticated
    using (false);

    create policy abuse_reports_admin_only_insert
    on public.abuse_reports
    for insert to authenticated
    with check (false);

    create policy abuse_reports_admin_only_update
    on public.abuse_reports
    for update to authenticated
    using (false)
    with check (false);

    create policy abuse_reports_admin_only_delete
    on public.abuse_reports
    for delete to authenticated
    using (false);

    raise warning 'public.is_active_admin_user(uuid) not found. Applied deny-all moderation policies until helper exists.';
  end if;
end
$$;

commit;

-- ============================================================================
-- Verification queries
-- ============================================================================

-- V1) Table existence and estimated row counts
select
  'moderation_list' as table_name,
  to_regclass('public.moderation_list') is not null as exists,
  coalesce(
    (
      select c.reltuples::bigint
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'moderation_list'
    ),
    0
  ) as estimated_rows
union all
select
  'abuse_reports' as table_name,
  to_regclass('public.abuse_reports') is not null as exists,
  coalesce(
    (
      select c.reltuples::bigint
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = 'abuse_reports'
    ),
    0
  ) as estimated_rows;

-- V2) Column verification for moderation_list
select
  c.column_name,
  c.data_type,
  c.is_nullable
from information_schema.columns c
where c.table_schema = 'public'
  and c.table_name = 'moderation_list'
  and c.column_name in (
    'id',
    'tenant_id',
    'list_mode',
    'entry_type',
    'entry_value',
    'severity',
    'status',
    'assigned_admin_id',
    'resolution_notes',
    'created_at'
  )
order by c.column_name;

-- V3) Column verification for abuse_reports
select
  c.column_name,
  c.data_type,
  c.is_nullable
from information_schema.columns c
where c.table_schema = 'public'
  and c.table_name = 'abuse_reports'
  and c.column_name in (
    'id',
    'tenant_id',
    'report_type',
    'entry_type',
    'entry_value',
    'severity',
    'status',
    'assigned_admin_id',
    'resolution_notes',
    'created_at'
  )
order by c.column_name;

-- V4) Policy verification
select
  p.schemaname,
  p.tablename,
  p.policyname,
  p.cmd,
  p.roles,
  p.qual,
  p.with_check
from pg_policies p
where p.schemaname = 'public'
  and p.tablename in ('moderation_list', 'abuse_reports')
order by p.tablename, p.policyname;

-- V5) Quick status/severity distribution snapshot
select 'moderation_list' as source, status, severity, count(*) as count
from public.moderation_list
group by status, severity
union all
select 'abuse_reports' as source, status, severity, count(*) as count
from public.abuse_reports
group by status, severity
order by source, status, severity;
