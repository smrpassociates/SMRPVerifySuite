-- SMRP VerifySuite — 002 firm analytics / assigned access / templates upgrade
-- Idempotent: safe to re-run. Apply AFTER 001_schema.sql (or run the updated
-- 001 alone on a fresh project — it contains this same section 15).
-- No client data, real signatures, PINs or UDINs are seeded here.

-- ============================================================================
-- 15. Firm dashboard / assigned access / report templates / archive-retention
--     (idempotent upgrade; also shipped as 002_firm_analytics_roles.sql for
--     databases that already applied 001 — running both is safe)
--
-- ACCESS MODEL (database-enforced):
--   * admin / partner: broad access to ALL engagements.
--   * reviewer / verifier / viewer: ONLY engagements assigned in
--     engagement_members; effective role is the LESSER of global profile
--     role and assigned role (assignment restricts, never elevates).
--   * viewer read-only; verifier writes verification data but cannot change
--     engagement setup/review/signing draft; reviewer (assigned) manages
--     engagement/review/import; archive/lock/retention/delete and report
--     template wording are admin/partner only.
--   * Archived engagements are read-only (admin/partner may unarchive).
--     Delete only when archived AND retention_until has passed.
--   * audit_log is append-only: no insert/update/delete policy or grant for
--     API roles; rows are written by security-definer triggers/RPCs only.
--     Audit read = broad, or accessible engagement, or own events.
--   * engagement_summary is security_invoker, so firm analytics computed
--     from it (or from the tables) only ever cover accessible engagements.
--   * Editing report template wording invalidates signed reports of that
--     module (trigger) and the wording is part of the snapshot hash for
--     reports signed after this upgrade. Reports signed before the upgrade
--     stay signed; their stored hash predates the template segment, so do
--     not compare it against a freshly computed hash to judge validity —
--     invalidation is driven by the triggers.
-- ============================================================================

-- 15a. Engagement lifecycle columns (archive / retention / backup status)
alter table public.engagements add column if not exists archived_at timestamptz;
alter table public.engagements add column if not exists archived_by uuid references public.profiles(id) on delete set null;
alter table public.engagements add column if not exists archive_reason text not null default '';
alter table public.engagements add column if not exists retention_until date;
alter table public.engagements add column if not exists retention_note text not null default '';
alter table public.engagements add column if not exists last_backup_at timestamptz;
alter table public.engagements add column if not exists last_backup_by text not null default '';
alter table public.engagements add column if not exists last_backup_file_name text not null default '';
update public.engagements set archived_at = coalesce(archived_at, updated_at)
 where status = 'archived' and archived_at is null;

-- 15b. Assigned access: engagement_members (access control; team_members
-- remains the per-engagement roster/allocation list)
create table if not exists public.engagement_members (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'verifier'
    check (role in ('admin','partner','reviewer','verifier','viewer')),
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (engagement_id, profile_id)
);
create index if not exists engagement_members_profile_idx
  on public.engagement_members(profile_id);
create index if not exists engagement_members_engagement_idx
  on public.engagement_members(engagement_id);
-- Backfill assignments from the existing roster where a login is linked.
insert into public.engagement_members(engagement_id, profile_id, role)
select engagement_id, profile_id, role from public.team_members
 where profile_id is not null
on conflict (engagement_id, profile_id) do nothing;

-- 15c. Editable report template wording (per module; partner/admin write)
create table if not exists public.report_templates (
  id uuid primary key default gen_random_uuid(),
  module text not null unique check (module in ('fixed','inventory')),
  scope text not null default '',
  methodology text not null default '',
  limitations text not null default '',
  remarks text not null default '',
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.report_templates(module, scope, methodology, limitations, remarks) values
 ('fixed',
  'Physical verification of fixed assets as per the register provided by the client, covering existence, location and tagging of assets at the site(s) stated in this report.',
  'Assets were physically sighted and agreed to the register; asset codes/tags, locations and quantities were recorded on site. Variances were discussed with client personnel present during verification.',
  'Verification was limited to assets made available and locations accessible during the visit. Ownership, valuation, impairment and condition beyond visible inspection were not examined. Assets held at third-party locations are covered only to the extent of confirmations received.',
  'Exceptions, if any, are listed in this report with management responses where provided. Management actions arising from this verification are tracked in the annexure.'),
 ('inventory',
  'Physical verification of inventory as per the stock records provided by the client, covering quantities on hand at the warehouse(s)/location(s) stated in this report.',
  'Inventory lines were physically counted/weighed/measured as applicable and agreed to book quantities. Cut-off documents and stock held by third parties were recorded as stated in this report.',
  'Verification was limited to stock made available and locations accessible during the count. Ownership, valuation, obsolescence provisioning and quality/condition beyond visible inspection were not examined. Stock held by third parties is covered only to the extent of confirmations received.',
  'Shortages, excesses and other exceptions, if any, are listed in this report with management responses where provided. Management actions arising from this verification are tracked in the annexure.')
on conflict (module) do nothing;
drop trigger if exists report_templates_updated_at on public.report_templates;
create trigger report_templates_updated_at before update on public.report_templates
  for each row execute function public.set_updated_at();

-- 15d. Acceptance checklist progress (see ACCEPTANCE_CHECKLIST.md)
create table if not exists public.acceptance_checklist (
  item_id text primary key,
  done boolean not null default false,
  done_by uuid references public.profiles(id) on delete set null,
  done_at timestamptz,
  note text not null default '',
  updated_at timestamptz not null default now()
);
drop trigger if exists acceptance_checklist_updated_at on public.acceptance_checklist;
create trigger acceptance_checklist_updated_at before update on public.acceptance_checklist
  for each row execute function public.set_updated_at();

-- 15e. Access helper functions (security definer: no RLS recursion)
create or replace function public.app_role_rank(p_role text) returns integer
language sql immutable as $$
  select case p_role when 'viewer' then 0 when 'verifier' then 1
    when 'reviewer' then 2 when 'partner' then 3 when 'admin' then 4 else -1 end
$$;
create or replace function public.app_uuid_or_null(p_text text) returns uuid
language plpgsql immutable as $$
begin
  return nullif(p_text, '')::uuid;
exception when others then
  return null;
end $$;
create or replace function public.app_is_broad() returns boolean
language sql stable as $$
  select public.app_can_read() and public.app_role() in ('admin','partner')
$$;
-- Effective role on one engagement; null = no access.
create or replace function public.app_engagement_role(p_engagement uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when not public.app_can_read() then null
    when public.app_role() in ('admin','partner') then public.app_role()
    else (select case when public.app_role_rank(m.role) <= public.app_role_rank(public.app_role())
                      then m.role else public.app_role() end
            from public.engagement_members m
           where m.engagement_id = p_engagement and m.profile_id = auth.uid())
  end
$$;
create or replace function public.app_can_access_engagement(p_engagement uuid) returns boolean
language sql stable as $$ select public.app_engagement_role(p_engagement) is not null $$;
create or replace function public.app_engagement_archived(p_engagement uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select archived_at is not null or status = 'archived'
                     from public.engagements where id = p_engagement), false)
$$;
-- Write verification data: assigned reviewer/verifier or broad; never viewer,
-- never archived, locked-final broad only.
create or replace function public.app_can_write_engagement(p_engagement uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_engagement_role(p_engagement) in ('admin','partner','reviewer','verifier')
     and not public.app_engagement_archived(p_engagement)
     and coalesce((select review_status <> 'locked_final'
                          or public.app_role() in ('admin','partner')
                     from public.engagements where id = p_engagement), false)
$$;
-- Review/setup/signing-draft: assigned reviewer or broad; never archived.
create or replace function public.app_can_review_engagement(p_engagement uuid) returns boolean
language sql stable as $$
  select public.app_engagement_role(p_engagement) in ('admin','partner','reviewer')
     and not public.app_engagement_archived(p_engagement)
$$;

-- 15f. Guards + audit/invalidation triggers
create or replace function public.engagements_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.module is distinct from old.module
     and exists (select 1 from public.records where engagement_id = old.id) then
    raise exception 'Module cannot change after records are imported';
  end if;
  -- Archive / retention fields: admin/partner only.
  if (new.archived_at, new.archive_reason, new.retention_until, new.retention_note)
     is distinct from
     (old.archived_at, old.archive_reason, old.retention_until, old.retention_note)
     and not public.app_is_broad()
     and coalesce(current_setting('app.signing_rpc', true), '') <> 'on' then
    raise exception 'Only admin/partner can archive or set retention';
  end if;
  -- Archived engagements are read-only except admin/partner (unarchive).
  if (old.archived_at is not null or old.status = 'archived')
     and not public.app_is_broad()
     and coalesce(current_setting('app.signing_rpc', true), '') <> 'on' then
    raise exception 'Engagement is archived (read-only)';
  end if;
  if new.archived_at is not null then
    new.status := 'archived';
    if old.archived_at is null then
      new.archived_by := coalesce(new.archived_by, auth.uid());
    end if;
  elsif old.archived_at is not null and new.status = 'archived' then
    new.status := 'active';  -- unarchived
  end if;
  if new.review_status = 'locked_final' and old.review_status <> 'locked_final' then
    new.locked_at := now(); new.locked_by := auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists engagements_before_update on public.engagements;
create trigger engagements_before_update before update on public.engagements
  for each row execute function public.engagements_before_update();

-- A reviewer who creates an engagement is auto-assigned to it.
create or replace function public.engagements_after_insert_assign() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and public.app_role() = 'reviewer' then
    insert into public.engagement_members(engagement_id, profile_id, role, assigned_by)
    values (new.id, auth.uid(), 'reviewer', auth.uid())
    on conflict (engagement_id, profile_id) do nothing;
  end if;
  perform public.audit_write(new.id, 'engagement_created', 'engagement',
    new.id::text, jsonb_build_object('client_name', new.client_name, 'module', new.module));
  return new;
end $$;
drop trigger if exists engagements_after_insert_assign on public.engagements;
create trigger engagements_after_insert_assign after insert on public.engagements
  for each row execute function public.engagements_after_insert_assign();

create or replace function public.engagement_members_after_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_engagement uuid := coalesce(new.engagement_id, old.engagement_id);
begin
  perform public.audit_write(v_engagement,
    'engagement_member_' || lower(tg_op), 'engagement_member',
    coalesce(new.id, old.id)::text,
    jsonb_build_object('profile_id', coalesce(new.profile_id, old.profile_id),
                       'role', coalesce(new.role, old.role)));
  return coalesce(new, old);
end $$;
drop trigger if exists engagement_members_after_change on public.engagement_members;
create trigger engagement_members_after_change
  after insert or update or delete on public.engagement_members
  for each row execute function public.engagement_members_after_change();

-- Template wording is signed content: any edit invalidates signed reports
-- of that module (partner must re-sign) and is audit-logged.
create or replace function public.report_templates_after_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare e record;
begin
  if tg_op = 'UPDATE'
     and (new.scope, new.methodology, new.limitations, new.remarks)
         is not distinct from (old.scope, old.methodology, old.limitations, old.remarks) then
    return new;
  end if;
  perform public.audit_write(null, 'report_template_updated', 'report_template',
    new.id::text, jsonb_build_object('module', new.module));
  for e in select id from public.engagements where module = new.module loop
    perform public.invalidate_signing(e.id,
      'Report template wording changed after signing');
  end loop;
  return new;
end $$;
drop trigger if exists report_templates_after_change on public.report_templates;
create trigger report_templates_after_change
  after update on public.report_templates
  for each row execute function public.report_templates_after_change();

-- Retention delete RPC: admin/partner + archived + retention passed + reason.
-- Writes an audit tombstone (engagement_id becomes null on delete via FK).
create or replace function public.delete_engagement_retention(
  p_engagement uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.engagements%rowtype;
begin
  if not public.app_is_broad() then
    return jsonb_build_object('ok', false, 'error', 'admin_or_partner_only');
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  select * into e from public.engagements where id = p_engagement for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if e.archived_at is null and e.status <> 'archived' then
    return jsonb_build_object('ok', false, 'error', 'not_archived');
  end if;
  if e.retention_until is null or e.retention_until > current_date then
    return jsonb_build_object('ok', false, 'error', 'retention_not_passed',
                              'retention_until', e.retention_until);
  end if;
  perform public.audit_write(p_engagement, 'engagement_deleted', 'engagement',
    p_engagement::text, jsonb_build_object('client_name', e.client_name,
      'module', e.module, 'retention_until', e.retention_until,
      'reason', trim(p_reason)));
  delete from public.engagements where id = p_engagement;
  return jsonb_build_object('ok', true);
end $$;

-- 15g. Snapshot hash now includes template wording; RPC access checks
create or replace function public.compute_snapshot_hash(p_engagement uuid)
returns text language sql stable security definer
set search_path = public, extensions as $$
  select encode(digest(coalesce((
    select e.module || '|' || e.client_name || '|' || e.site || '|' ||
           coalesce(e.register_as_at::text, '') || '|' || coalesce(e.report_date_type,'') || '|' || coalesce(e.report_period_from::text,'') || '|' || coalesce(e.report_period_to::text,'') || '|' || coalesce(e.report_period_label,'') || '|' ||
           coalesce(array_to_string(e.locations, ','), '') || '|' ||
           e.client_contact_name || '|' || e.site_contact_name || '|' ||
           coalesce(array_to_string(e.visit_dates, ','), '') || '|' ||
           coalesce(e.report_due_date::text,'') || '|' || e.billing_status || '|' ||
           coalesce(e.fees_amount::text,'') || '|' || e.site_access_notes || '|' ||
           e.sampling_mode || '|' || e.sampling_method || '|' ||
           coalesce(e.materiality_threshold::text,'') || '|' ||
           e.sampling_coverage_percent::text || '|' || e.sampling_percent::text || '|' ||
           coalesce(e.sampling_size::text,'') || '|' || e.sampling_seed || '|' ||
           coalesce(array_to_string(e.sampling_manual_codes, ','), '') || '|' ||
           e.sampling_risk_note
      from public.engagements e where e.id = p_engagement), '')
    || '#records#' || coalesce((
    select string_agg(
             r.id::text || '|' || r.code || '|' || r.name || '|' || r.category
             || '|' || coalesce(r.book_qty::text, '') || '|'
             || coalesce(r.physical_qty::text, '') || '|' || r.uom || '|'
             || r.location || '|' || r.warehouse || '|' || r.actual_location
             || '|' || r.status || '|' || r.exception_type || '|'
             || r.tagging_done::text || '|' || r.custom::text || '|'
             || r.selected_for_verification::text || '|' || r.selection_reason || '|'
             || r.photos::text, E'\n' order by r.id)
      from public.records r where r.engagement_id = p_engagement), '')
    || '#actions#' || coalesce((
    select string_agg(a.id::text || '|' || a.action || '|' || a.owner || '|'
                      || coalesce(a.due_date::text,'') || '|' || a.status || '|'
                      || a.closure_evidence_note || '|' || a.closure_evidence_file_name
                      || '|' || a.closure_evidence_storage_path,
                      E'\n' order by a.id)
      from public.management_actions a where a.engagement_id = p_engagement), '')
    || '#attendance#' || coalesce((
    select string_agg(t.id::text || '|' || t.attendance_date::text || '|'
                      || t.member_name || '|' || t.role || '|' || t.location,
                      E'\n' order by t.id)
      from public.team_attendance t where t.engagement_id = p_engagement), '')
    || '#third_party#' || coalesce((
    select string_agg(t.id::text || '|' || t.holder_type || '|' || t.holder_name
                      || '|' || t.items_description || '|'
                      || coalesce(t.qty::text,'') || '|' || coalesce(t.value::text,'')
                      || '|' || coalesce(t.requested_date::text,'') || '|'
                      || coalesce(t.received_date::text,'') || '|' || t.status || '|'
                      || t.evidence_note || '|' || t.evidence_file_name || '|'
                      || t.evidence_storage_path || '|'
                      || coalesce(t.follow_up_date::text,''),
                      E'\n' order by t.id)
      from public.third_party_confirmations t
     where t.engagement_id = p_engagement), '')
    || '#confirmations#' || coalesce((
    select string_agg(c.id::text || '|' || c.scope || '|' || c.snapshot_hash,
                      E'\n' order by c.id)
      from public.client_confirmations c
     where c.engagement_id = p_engagement and c.status = 'active'), '')
    || '#report_template#' || coalesce((
    select t.scope || '|' || t.methodology || '|' || t.limitations || '|' || t.remarks
      from public.report_templates t
      join public.engagements e2 on e2.module = t.module
     where e2.id = p_engagement), ''),
    'sha256'), 'hex')
$$;
create or replace function public.app_snapshot_hash(p_engagement uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if not public.app_can_access_engagement(p_engagement) then raise exception 'not authorised'; end if;
  return public.compute_snapshot_hash(p_engagement);
end $$;
create or replace function public.create_report_signing_draft(
  p_engagement uuid, p_signatory uuid, p_place text default '',
  p_report_date date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not (public.app_can_review_engagement(p_engagement) or public.app_is_broad()) then
    return jsonb_build_object('ok', false, 'error', 'not_authorised');
  end if;
  if not exists (select 1 from public.partner_signatories
                  where id = p_signatory and is_active) then
    return jsonb_build_object('ok', false, 'error', 'signatory_not_found_or_inactive');
  end if;
  if exists (select 1 from public.report_signing
              where engagement_id = p_engagement and status = 'signed') then
    return jsonb_build_object('ok', false, 'error', 'already_signed');
  end if;
  -- Supersede any earlier awaiting draft by revoking it without a signature.
  perform set_config('app.signing_rpc', 'on', true);
  update public.report_signing
     set status = 'revoked', revoked_at = now(), revoked_by = auth.uid(),
         revoke_reason = 'Superseded by a new signing draft'
   where engagement_id = p_engagement and status = 'awaiting_signature';
  insert into public.report_signing(engagement_id, signatory_id, place,
                                    report_date, requested_by)
  values (p_engagement, p_signatory, coalesce(p_place, ''), p_report_date, auth.uid())
  returning id into v_id;
  perform public.audit_write(p_engagement, 'report_signing_requested',
    'report_signing', v_id::text,
    jsonb_build_object('signatory_id', p_signatory, 'place', p_place));
  return jsonb_build_object('ok', true, 'signing_id', v_id,
                            'status', 'awaiting_signature');
end $$;
create or replace function public.log_audit_event(
  p_engagement uuid, p_action text, p_detail jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.app_can_read() then
    return jsonb_build_object('ok', false, 'error', 'not_authorised');
  end if;
  if p_engagement is not null
     and not public.app_can_access_engagement(p_engagement) then
    return jsonb_build_object('ok', false, 'error', 'not_authorised_for_engagement');
  end if;
  if p_action !~ '^[a-z0-9_]{3,64}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_action');
  end if;
  -- Strip anything that looks like credential material before storing.
  perform public.audit_write(p_engagement, p_action, 'engagement',
    coalesce(p_engagement::text, ''),
    coalesce(p_detail, '{}'::jsonb) - 'pin' - 'password' - 'token' - 'udin');
  return jsonb_build_object('ok', true);
end $$;

-- 15h. Analytics view: original columns preserved, lifecycle columns appended.
-- security_invoker + assigned-access RLS => analytics only cover accessible
-- engagements for reviewer/verifier/viewer; admin/partner see all.
create or replace view public.engagement_summary
with (security_invoker = true) as
  select e.id as engagement_id, e.module, e.client_name, e.review_status,
         count(r.id) as total_records,
         count(r.id) filter (where r.status <> 'pending') as completed_records,
         count(r.id) filter (where r.exception_type <> ''
                                or r.status in ('not_found','shortage','excess',
                                                'damaged','expired','obsolete',
                                                'mismatch','location_mismatch'))
           as exception_records,
         count(r.id) filter (where r.has_photo) as records_with_photo,
         coalesce(sum(r.book_qty), 0) as book_qty_total,
         coalesce(sum(r.physical_qty), 0) as physical_qty_total,
         e.report_date_type, e.sampling_mode, e.sampling_method,
         e.report_due_date, e.billing_status,
         count(r.id) filter (where r.selected_for_verification) as selected_records,
         (select count(*) from public.management_actions a
           where a.engagement_id = e.id and a.status <> 'closed'
             and a.due_date < current_date) as overdue_actions,
         (select count(*) from public.management_actions a
           where a.engagement_id = e.id and a.status <> 'closed') as open_actions,
         (select count(*) from public.third_party_confirmations t
           where t.engagement_id = e.id
             and t.status in ('not_requested','requested','partially_received','not_received'))
           as pending_third_party_confirmations,
         e.site, e.register_as_at, e.report_period_from, e.report_period_to,
         (e.archived_at is not null or e.status = 'archived') as archived,
         e.archived_at, e.retention_until, e.last_backup_at,
         (select rs.status from public.report_signing rs
           where rs.engagement_id = e.id
             and rs.status in ('awaiting_signature','signed')
           order by rs.created_at desc limit 1) as signing_status,
         (select count(*) from public.management_actions a
           where a.engagement_id = e.id and a.status = 'closed') as closed_actions,
         (select count(*) from public.third_party_confirmations t
           where t.engagement_id = e.id and t.status = 'received') as received_third_party_confirmations
    from public.engagements e
    left join public.records r on r.engagement_id = e.id
   group by e.id, e.module, e.client_name, e.review_status, e.report_date_type,
            e.sampling_mode, e.sampling_method, e.report_due_date, e.billing_status,
            e.site, e.register_as_at, e.report_period_from, e.report_period_to,
            e.archived_at, e.status, e.retention_until, e.last_backup_at;

-- 15i. RLS: assigned-access policies replace the earlier broad-read policies
alter table public.engagement_members enable row level security;
alter table public.report_templates enable row level security;
alter table public.acceptance_checklist enable row level security;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (public.app_email_allowed()
         and (id = auth.uid() or public.app_is_broad()));

drop policy if exists engagements_read on public.engagements;
create policy engagements_read on public.engagements for select to authenticated
  using (public.app_can_access_engagement(id));
drop policy if exists engagements_insert on public.engagements;
create policy engagements_insert on public.engagements for insert to authenticated
  with check (public.app_can_read()
              and public.app_role() in ('admin','partner','reviewer'));
drop policy if exists engagements_update on public.engagements;
create policy engagements_update on public.engagements for update to authenticated
  using (public.app_is_broad() or public.app_can_review_engagement(id))
  with check (public.app_is_broad() or public.app_can_review_engagement(id));
drop policy if exists engagements_delete on public.engagements;
create policy engagements_delete on public.engagements for delete to authenticated
  using (public.app_is_broad()
         and (archived_at is not null or status = 'archived')
         and retention_until is not null and retention_until <= current_date);

drop policy if exists engagement_members_read on public.engagement_members;
create policy engagement_members_read on public.engagement_members
  for select to authenticated
  using (public.app_is_broad() or profile_id = auth.uid()
         or public.app_can_access_engagement(engagement_id));
drop policy if exists engagement_members_write on public.engagement_members;
create policy engagement_members_write on public.engagement_members
  for all to authenticated
  using (public.app_is_broad()) with check (public.app_is_broad());

drop policy if exists team_members_read on public.team_members;
create policy team_members_read on public.team_members for select to authenticated
  using (public.app_can_access_engagement(engagement_id));
drop policy if exists team_members_write on public.team_members;
create policy team_members_write on public.team_members for all to authenticated
  using (public.app_is_broad()) with check (public.app_is_broad());

drop policy if exists records_read on public.records;
create policy records_read on public.records for select to authenticated
  using (public.app_can_access_engagement(engagement_id));
drop policy if exists records_insert on public.records;
create policy records_insert on public.records for insert to authenticated
  with check (public.app_can_write_engagement(engagement_id));
drop policy if exists records_update on public.records;
create policy records_update on public.records for update to authenticated
  using (public.app_can_write_engagement(engagement_id))
  with check (public.app_can_write_engagement(engagement_id));
drop policy if exists records_delete on public.records;
create policy records_delete on public.records for delete to authenticated
  using (public.app_is_broad() or public.app_can_review_engagement(engagement_id));

drop policy if exists record_photos_read on public.record_photos;
create policy record_photos_read on public.record_photos for select to authenticated
  using (public.app_can_access_engagement(engagement_id));
drop policy if exists record_photos_insert on public.record_photos;
create policy record_photos_insert on public.record_photos for insert to authenticated
  with check (public.app_can_write_engagement(engagement_id));
drop policy if exists record_photos_update on public.record_photos;
create policy record_photos_update on public.record_photos for update to authenticated
  using (public.app_can_write_engagement(engagement_id))
  with check (public.app_can_write_engagement(engagement_id));
drop policy if exists record_photos_delete on public.record_photos;
create policy record_photos_delete on public.record_photos for delete to authenticated
  using (public.app_is_broad() or public.app_can_review_engagement(engagement_id)
         or uploaded_by = auth.uid());

drop policy if exists client_confirmations_read on public.client_confirmations;
create policy client_confirmations_read on public.client_confirmations
  for select to authenticated
  using (public.app_can_access_engagement(engagement_id));
drop policy if exists client_confirmations_insert on public.client_confirmations;
create policy client_confirmations_insert on public.client_confirmations
  for insert to authenticated
  with check (public.app_can_write_engagement(engagement_id));
drop policy if exists client_confirmations_update on public.client_confirmations;
create policy client_confirmations_update on public.client_confirmations
  for update to authenticated
  using (public.app_is_broad() or public.app_can_review_engagement(engagement_id))
  with check (public.app_is_broad() or public.app_can_review_engagement(engagement_id));
-- client_confirmations_delete stays admin-only (section 12).

drop policy if exists report_signing_read on public.report_signing;
create policy report_signing_read on public.report_signing
  for select to authenticated
  using (public.app_can_access_engagement(engagement_id));
drop policy if exists report_signing_insert on public.report_signing;
create policy report_signing_insert on public.report_signing
  for insert to authenticated
  with check ((public.app_is_broad() or public.app_can_review_engagement(engagement_id))
              and status = 'awaiting_signature'
              and signed_at is null and udin is null and snapshot_hash is null);
drop policy if exists report_signing_update on public.report_signing;
create policy report_signing_update on public.report_signing
  for update to authenticated
  using ((public.app_is_broad() or public.app_can_review_engagement(engagement_id))
         and status = 'awaiting_signature')
  with check ((public.app_is_broad() or public.app_can_review_engagement(engagement_id))
              and status = 'awaiting_signature'
              and signed_at is null and udin is null and snapshot_hash is null);
-- report_signing_delete stays admin-only and never signed (section 12).

drop policy if exists import_templates_read on public.import_templates;
create policy import_templates_read on public.import_templates
  for select to authenticated
  using (public.app_can_read()
         and (engagement_id is null
              or public.app_can_access_engagement(engagement_id)));
drop policy if exists import_templates_insert on public.import_templates;
create policy import_templates_insert on public.import_templates
  for insert to authenticated
  with check (public.app_can_read()
              and public.app_role() in ('admin','partner','reviewer')
              and (engagement_id is null or public.app_is_broad()
                   or public.app_can_review_engagement(engagement_id)));
drop policy if exists import_templates_update on public.import_templates;
create policy import_templates_update on public.import_templates
  for update to authenticated
  using (public.app_is_broad() or created_by = auth.uid())
  with check (public.app_is_broad() or created_by = auth.uid());
drop policy if exists import_templates_delete on public.import_templates;
create policy import_templates_delete on public.import_templates
  for delete to authenticated
  using (public.app_is_broad() or created_by = auth.uid());

-- Audit: append-only. Read = broad / accessible engagement / own events.
-- No insert/update/delete policy exists for API roles (by design).
drop policy if exists audit_log_read on public.audit_log;
create policy audit_log_read on public.audit_log
  for select to authenticated
  using (public.app_is_broad() or actor_id = auth.uid()
         or (engagement_id is not null
             and public.app_can_access_engagement(engagement_id)));

drop policy if exists report_templates_read on public.report_templates;
create policy report_templates_read on public.report_templates
  for select to authenticated using (public.app_can_read());
drop policy if exists report_templates_write on public.report_templates;
create policy report_templates_write on public.report_templates
  for all to authenticated
  using (public.app_is_broad()) with check (public.app_is_broad());

drop policy if exists acceptance_checklist_read on public.acceptance_checklist;
create policy acceptance_checklist_read on public.acceptance_checklist
  for select to authenticated using (public.app_can_read());
drop policy if exists acceptance_checklist_write on public.acceptance_checklist;
create policy acceptance_checklist_write on public.acceptance_checklist
  for all to authenticated
  using (public.app_can_read()
         and public.app_role() in ('admin','partner','reviewer'))
  with check (public.app_can_read()
              and public.app_role() in ('admin','partner','reviewer'));

-- Engagement-scoped content tables + legacy tables: assigned access.
do $$
declare t text;
begin
  foreach t in array array['management_actions','team_attendance',
                           'third_party_confirmations','assets',
                           'asset_photos','verification_events'] loop
    execute format('drop policy if exists %I_read on public.%I', t, t);
    execute format('create policy %I_read on public.%I for select to authenticated '
                   'using (public.app_can_access_engagement(engagement_id))', t, t);
    execute format('drop policy if exists %I_insert on public.%I', t, t);
    execute format('create policy %I_insert on public.%I for insert to authenticated '
                   'with check (public.app_can_write_engagement(engagement_id))', t, t);
    execute format('drop policy if exists %I_update on public.%I', t, t);
    execute format('create policy %I_update on public.%I for update to authenticated '
                   'using (public.app_can_write_engagement(engagement_id)) '
                   'with check (public.app_can_write_engagement(engagement_id))', t, t);
    execute format('drop policy if exists %I_delete on public.%I', t, t);
    execute format('create policy %I_delete on public.%I for delete to authenticated '
                   'using (public.app_is_broad() '
                   'or public.app_can_review_engagement(engagement_id))', t, t);
  end loop;
end $$;

-- Storage: asset-photos/<engagement_id>/... and signatures/client/<engagement_id>/...
-- follow assigned access; partner signature folder stays owner-partner only.
drop policy if exists asset_photos_read on storage.objects;
create policy asset_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'asset-photos'
         and public.app_can_access_engagement(
               public.app_uuid_or_null((storage.foldername(name))[1])));
drop policy if exists asset_photos_insert on storage.objects;
create policy asset_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'asset-photos'
              and public.app_can_write_engagement(
                    public.app_uuid_or_null((storage.foldername(name))[1])));
drop policy if exists asset_photos_update on storage.objects;
create policy asset_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'asset-photos'
         and public.app_can_write_engagement(
               public.app_uuid_or_null((storage.foldername(name))[1])))
  with check (bucket_id = 'asset-photos'
              and public.app_can_write_engagement(
                    public.app_uuid_or_null((storage.foldername(name))[1])));
drop policy if exists asset_photos_delete on storage.objects;
create policy asset_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'asset-photos'
         and (public.app_is_broad()
              or public.app_can_review_engagement(
                   public.app_uuid_or_null((storage.foldername(name))[1]))));

drop policy if exists signatures_read on storage.objects;
create policy signatures_read on storage.objects for select to authenticated
  using (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client'
        and public.app_can_access_engagement(
              public.app_uuid_or_null((storage.foldername(name))[2])))));
drop policy if exists signatures_insert on storage.objects;
create policy signatures_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client'
        and public.app_can_write_engagement(
              public.app_uuid_or_null((storage.foldername(name))[2])))));
drop policy if exists signatures_update on storage.objects;
create policy signatures_update on storage.objects for update to authenticated
  using (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client'
        and public.app_can_write_engagement(
              public.app_uuid_or_null((storage.foldername(name))[2])))))
  with check (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client'
        and public.app_can_write_engagement(
              public.app_uuid_or_null((storage.foldername(name))[2])))));
drop policy if exists signatures_delete on storage.objects;
create policy signatures_delete on storage.objects for delete to authenticated
  using (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client'
        and (public.app_is_broad()
             or public.app_can_review_engagement(
                  public.app_uuid_or_null((storage.foldername(name))[2]))))));

-- 15j. Privileges for the new tables/functions (RLS still applies)
revoke all on public.engagement_members, public.report_templates,
  public.acceptance_checklist from anon;
grant select, insert, update, delete on
  public.engagement_members, public.report_templates,
  public.acceptance_checklist to authenticated;
-- Audit append-only at privilege level too.
revoke insert, update, delete on public.audit_log from authenticated, anon;
grant select on public.audit_log, public.engagement_summary to authenticated;
revoke execute on function
  public.app_role_rank(text), public.app_is_broad(), public.app_uuid_or_null(text),
  public.app_engagement_role(uuid), public.app_can_access_engagement(uuid),
  public.app_engagement_archived(uuid),
  public.app_can_write_engagement(uuid),
  public.app_can_review_engagement(uuid),
  public.delete_engagement_retention(uuid, text),
  public.engagements_after_insert_assign(),
  public.engagement_members_after_change(),
  public.report_templates_after_change()
  from public, anon;
grant execute on function
  public.app_role_rank(text), public.app_is_broad(), public.app_uuid_or_null(text),
  public.app_engagement_role(uuid), public.app_can_access_engagement(uuid),
  public.app_engagement_archived(uuid),
  public.app_can_write_engagement(uuid),
  public.app_can_review_engagement(uuid),
  public.delete_engagement_retention(uuid, text)
  to authenticated;
