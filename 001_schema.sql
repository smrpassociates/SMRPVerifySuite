-- ============================================================================
-- SMRP VerifySuite — Fixed Asset & Inventory Physical Verification
-- Firm-owned Supabase schema (Postgres + Auth + private Storage + RLS)
-- Created by SMRP & Associates LLP
--
-- BEFORE RUNNING (fresh project or upgrade from the earlier tracker schema):
--   1. Replace 'yourfirm.example' in app_allowed_domains() below with the
--      firm's real email domain(s), and set the SAME domain as
--      VITE_ALLOWED_EMAIL_DOMAIN in the frontend environment.
--   2. Run the whole file in Supabase Dashboard > SQL Editor, or apply it
--      with the Supabase CLI (`supabase db push`). It is idempotent: safe to
--      re-run; it also upgrades the earlier fixed-asset-only schema in place.
--   3. No client data, real signatures, PINs or UDINs are seeded here.
--      Dummy/demo data lives only in the frontend demo mode.
--
-- SECURITY MODEL (enforced in the database, not only in the UI)
--   * Sign-in identity must be on an allowed firm domain AND have an active
--     profile. Roles: admin / partner / reviewer / verifier / viewer.
--   * Partner PINs are stored only as a bcrypt hash (pgcrypto crypt/gen_salt)
--     in partner_signatories.pin_hash / pin_salt. Those columns are NEVER
--     granted to the anon/authenticated API roles (column-level privileges),
--     so no client query can read them. The frontend must select explicit
--     safe columns, or use the partner_signatories_safe view.
--   * Signing is partner-only and server-side: sign_report() checks that the
--     signed-in user IS the selected signatory (profile + email match), has
--     role 'partner', enters their own PIN, and confirms an 18-character
--     UDIN. Team members can only create an "awaiting signature" draft.
--   * Wrong PINs increment a lockout counter (5 failures -> 15-minute lock).
--     Expected failures RETURN jsonb {ok:false,...} instead of raising, so
--     the counter increment commits. The frontend MUST check `ok`.
--   * Forgot PIN: only via a single-use, expiring token issued to the
--     partner's registered email by a trusted server component (Edge
--     Function with the service-role key). Admins cannot view/reset PINs.
--   * Any later change to records / engagement / client confirmations
--     invalidates a signed report and flags reconfirmation; the partner
--     must sign again. A server-computed snapshot hash binds the signature
--     to the exact data signed.
--   * Report date selector in BOTH modules: engagements.report_date_type
--     ('as_on' | 'period'; new-engagement defaults fixed='period',
--     inventory='as_on', switchable). Wording: 'as on 31 March 2026' or
--     'for the period 1 April 2025 to 31 March 2026' / 'for the period
--     FY 2025-26' (label, never duplicated). Changing date type/dates/label
--     after signing invalidates the signature (trigger + snapshot hash).
--   * Also: management action tracker, engagement control + team attendance,
--     sampling/materiality (records.selected_for_verification), and
--     third-party confirmations — all RLS-gated, audit-logged, included in
--     the snapshot hash, and any change after signing invalidates signing.
--   * Explicitly EXCLUDED (do not add): document checklist, previous-year
--     comparison, fixed-asset movement reconciliation, inventory
--     roll-forward/roll-back.
--   * Storage buckets asset-photos and signatures are PRIVATE. Partner
--     signature images are readable only by that partner; a signed final
--     report for the team must be produced by the signing partner's session
--     or by an Edge Function that first checks status='signed'.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Allowed email domain(s)  *** EDIT THIS BEFORE RUNNING ***
-- ----------------------------------------------------------------------------
create or replace function public.app_allowed_domains() returns text[]
language sql immutable as $$ select array['yourfirm.example']::text[] $$;

-- Backwards-compatible single-domain accessor (first allowed domain).
create or replace function public.app_allowed_domain() returns text
language sql immutable as $$ select (public.app_allowed_domains())[1] $$;

create or replace function public.app_current_email() returns text
language sql stable as $$ select lower(nullif(auth.jwt() ->> 'email', '')) $$;

create or replace function public.app_email_allowed() returns boolean
language sql stable as $$
  select public.app_current_email() is not null
     and split_part(public.app_current_email(), '@', 2)
         = any (public.app_allowed_domains())
$$;

-- ----------------------------------------------------------------------------
-- 2. Profiles and roles: admin / partner / reviewer / verifier / viewer
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  full_name text not null default '',
  role text not null default 'viewer'
    check (role in ('admin','partner','reviewer','verifier','viewer')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Upgrade path from the earlier 3-role schema.
alter table public.profiles add column if not exists is_active boolean not null default true;
alter table public.profiles add column if not exists updated_at timestamptz not null default now();
do $$ begin
  alter table public.profiles drop constraint if exists profiles_role_check;
  alter table public.profiles add constraint profiles_role_check
    check (role in ('admin','partner','reviewer','verifier','viewer'));
end $$;

-- Auto-create a viewer profile on first sign-in. Promote the first admin
-- manually (see README). Outsiders get a profile row but RLS blocks all data
-- because their email domain is not allowed.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, email, full_name)
  values (new.id, lower(new.email), coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Role helpers. app_role() is security definer so RLS policies that call it
-- do not recurse into the profiles policies.
create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select role from public.profiles
      where id = auth.uid() and is_active
        and lower(email) = public.app_current_email()),
    'viewer')
$$;
create or replace function public.app_has_profile() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                  where id = auth.uid() and is_active
                    and lower(email) = public.app_current_email())
$$;
create or replace function public.app_can_read() returns boolean
language sql stable as $$
  select auth.uid() is not null and public.app_email_allowed()
     and public.app_has_profile()
$$;
-- Write = verify/count/import/upload. Viewer is read-only.
create or replace function public.app_can_write() returns boolean
language sql stable as $$
  select public.app_can_read()
     and public.app_role() in ('admin','partner','reviewer','verifier')
$$;
-- Review = manage engagements/team, review workflow, delete records.
create or replace function public.app_can_review() returns boolean
language sql stable as $$
  select public.app_can_read()
     and public.app_role() in ('admin','partner','reviewer')
$$;
create or replace function public.app_is_admin() returns boolean
language sql stable as $$ select public.app_can_read() and public.app_role() = 'admin' $$;
create or replace function public.app_is_partner() returns boolean
language sql stable as $$ select public.app_can_read() and public.app_role() = 'partner' $$;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Engagements (module: 'fixed' | 'inventory')
-- ----------------------------------------------------------------------------
create table if not exists public.engagements (
  id uuid primary key default gen_random_uuid(),
  module text not null default 'fixed' check (module in ('fixed','inventory')),
  client_name text not null check (length(trim(client_name)) > 0),
  site text not null default '',
  locations text[] not null default '{}',          -- sites / warehouses in scope
  register_as_at date,
  report_period_from date,
  report_period_to date,          -- defaults to register_as_at when null
  report_period_label text not null default '',  -- e.g. 'FY 2025-26'; blank = derive from dates
  report_date_type text check (report_date_type in ('as_on','period')),
    -- null on insert -> trigger defaults by module (fixed 'period', inventory 'as_on')
  -- Engagement control (point 6); attendance rows live in team_attendance
  client_contact_name text not null default '',
  client_contact_designation text not null default '',
  client_contact_email text not null default '',
  client_contact_mobile text not null default '',
  site_contact_name text not null default '',
  site_contact_designation text not null default '',
  site_contact_email text not null default '',
  site_contact_mobile text not null default '',
  visit_dates date[] not null default '{}',
  billing_status text not null default 'not_billed'
    check (billing_status in ('not_billed','billed','part_paid','paid','waived','not_applicable')),
  fees_amount numeric(18,2),
  fees_remarks text not null default '',
  site_access_notes text not null default '',
  -- Sampling / materiality (point 7); per-record flag on records
  sampling_mode text not null default 'full' check (sampling_mode in ('full','sample')),
  sampling_method text not null default 'materiality'
    check (sampling_method in ('materiality','top_value','random','stratified','risk_based','manual')),
  materiality_threshold numeric(18,2),
  sampling_coverage_percent numeric(6,2) not null default 80,
  sampling_percent numeric(6,2) not null default 25,
  sampling_size integer,
  sampling_seed text not null default 'SMRP-2026',  -- reproducible random/stratified
  sampling_manual_codes text[] not null default '{}',
  sampling_risk_note text not null default '',
  sampling_generated_at timestamptz,
  sampling_generated_by text not null default '',
  sampling_change_reason text not null default '',  -- mandatory regenerate reason after verification starts (app-enforced + audit)
  firm_name text not null default 'SMRP & Associates LLP',
  prepared_by text not null default '',
  status text not null default 'active'
    check (status in ('active','completed','archived')),
  review_status text not null default 'draft'
    check (review_status in ('draft','in_progress','submitted_for_review',
                             'reviewed','partner_approved','locked_final')),
  photo_policy text not null default 'optional'
    check (photo_policy in ('optional','required_verified','required_exceptions')),
  settings jsonb not null default '{}'::jsonb,     -- tolerances, report columns, UOM master, blind count, ...
  notes text not null default '',
  report_due_date date,
  reconfirmation_required boolean not null default false,
  locked_at timestamptz,
  locked_by uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Upgrade path: add VerifySuite columns to a pre-existing engagements table.
alter table public.engagements add column if not exists module text not null default 'fixed';
alter table public.engagements add column if not exists locations text[] not null default '{}';
alter table public.engagements add column if not exists review_status text not null default 'draft';
alter table public.engagements add column if not exists photo_policy text not null default 'optional';
alter table public.engagements add column if not exists settings jsonb not null default '{}'::jsonb;
alter table public.engagements add column if not exists reconfirmation_required boolean not null default false;
alter table public.engagements add column if not exists locked_at timestamptz;
alter table public.engagements add column if not exists locked_by uuid references public.profiles(id) on delete set null;
alter table public.engagements add column if not exists created_by uuid references public.profiles(id) on delete set null;
alter table public.engagements add column if not exists report_period_from date;
alter table public.engagements add column if not exists report_period_to date;
alter table public.engagements add column if not exists report_period_label text not null default '';
alter table public.engagements add column if not exists report_date_type text;
alter table public.engagements add column if not exists client_contact_name text not null default '';
alter table public.engagements add column if not exists client_contact_designation text not null default '';
alter table public.engagements add column if not exists client_contact_email text not null default '';
alter table public.engagements add column if not exists client_contact_mobile text not null default '';
alter table public.engagements add column if not exists site_contact_name text not null default '';
alter table public.engagements add column if not exists site_contact_designation text not null default '';
alter table public.engagements add column if not exists site_contact_email text not null default '';
alter table public.engagements add column if not exists site_contact_mobile text not null default '';
alter table public.engagements add column if not exists visit_dates date[] not null default '{}';
alter table public.engagements add column if not exists billing_status text not null default 'not_billed';
alter table public.engagements add column if not exists fees_amount numeric(18,2);
alter table public.engagements add column if not exists fees_remarks text not null default '';
alter table public.engagements add column if not exists site_access_notes text not null default '';
alter table public.engagements add column if not exists sampling_mode text not null default 'full';
alter table public.engagements add column if not exists sampling_method text not null default 'materiality';
alter table public.engagements add column if not exists materiality_threshold numeric(18,2);
alter table public.engagements add column if not exists sampling_coverage_percent numeric(6,2) not null default 80;
alter table public.engagements add column if not exists sampling_percent numeric(6,2) not null default 25;
alter table public.engagements add column if not exists sampling_size integer;
alter table public.engagements add column if not exists sampling_seed text not null default 'SMRP-2026';
alter table public.engagements add column if not exists sampling_manual_codes text[] not null default '{}';
alter table public.engagements add column if not exists sampling_risk_note text not null default '';
alter table public.engagements add column if not exists sampling_generated_at timestamptz;
alter table public.engagements add column if not exists sampling_generated_by text not null default '';
alter table public.engagements add column if not exists sampling_change_reason text not null default '';
-- Backfill date type for pre-selector rows, preserving the wording they showed:
-- a stored period label/from-date means 'period', otherwise 'as_on'.
update public.engagements
   set report_date_type = case
     when coalesce(report_period_label,'') <> '' or report_period_from is not null
     then 'period' else 'as_on' end
 where report_date_type is null;
do $$ begin
  alter table public.engagements drop constraint if exists engagements_module_check;
  alter table public.engagements add constraint engagements_module_check
    check (module in ('fixed','inventory'));
  alter table public.engagements drop constraint if exists engagements_review_status_check;
  alter table public.engagements add constraint engagements_review_status_check
    check (review_status in ('draft','in_progress','submitted_for_review',
                             'reviewed','partner_approved','locked_final'));
  alter table public.engagements drop constraint if exists engagements_photo_policy_check;
  alter table public.engagements add constraint engagements_photo_policy_check
    check (photo_policy in ('optional','required_verified','required_exceptions'));
  alter table public.engagements drop constraint if exists engagements_report_date_type_check;
  alter table public.engagements add constraint engagements_report_date_type_check
    check (report_date_type in ('as_on','period'));
  alter table public.engagements drop constraint if exists engagements_billing_status_check;
  alter table public.engagements add constraint engagements_billing_status_check
    check (billing_status in ('not_billed','billed','part_paid','paid','waived','not_applicable'));
  alter table public.engagements drop constraint if exists engagements_sampling_mode_check;
  alter table public.engagements add constraint engagements_sampling_mode_check
    check (sampling_mode in ('full','sample'));
  alter table public.engagements drop constraint if exists engagements_sampling_method_check;
  alter table public.engagements add constraint engagements_sampling_method_check
    check (sampling_method in ('materiality','top_value','random','stratified','risk_based','manual'));
end $$;
drop trigger if exists engagements_updated_at on public.engagements;
create trigger engagements_updated_at before update on public.engagements
  for each row execute function public.set_updated_at();
-- New-engagement date-type default by module when the client does not send one:
-- fixed assets 'period', inventory 'as_on' (either can be switched later).
create or replace function public.engagements_before_insert() returns trigger
language plpgsql as $$
begin
  if new.report_date_type is null then
    new.report_date_type := case when new.module = 'inventory' then 'as_on' else 'period' end;
  end if;
  return new;
end $$;
drop trigger if exists engagements_before_insert on public.engagements;
create trigger engagements_before_insert before insert on public.engagements
  for each row execute function public.engagements_before_insert();

-- Team roster / allocation per engagement (profile_id links a login, if any).
create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  name text not null,
  email text not null default '',
  role text not null default 'verifier'
    check (role in ('admin','partner','reviewer','verifier','viewer')),
  created_at timestamptz not null default now()
);
alter table public.team_members add column if not exists profile_id uuid
  references public.profiles(id) on delete set null;
do $$ begin
  alter table public.team_members drop constraint if exists team_members_role_check;
  alter table public.team_members add constraint team_members_role_check
    check (role in ('admin','partner','reviewer','verifier','viewer'));
end $$;
create index if not exists team_members_engagement_idx on public.team_members(engagement_id);

-- ----------------------------------------------------------------------------
-- 4. Records — one row per fixed asset OR inventory line (canonical table)
--    Unlimited client columns are preserved in `custom` (jsonb); the original
--    imported row is kept in `source_row`. UOM is free text (custom UOMs
--    allowed; never total quantities across different UOMs in reports).
-- ----------------------------------------------------------------------------
create table if not exists public.records (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  module text not null default 'fixed' check (module in ('fixed','inventory')),
  code text not null default '',                   -- asset code / item code / SKU
  name text not null default '',                   -- asset / item description
  category text not null default '',               -- block / category / group
  -- Book vs physical
  book_qty numeric(18,4),                          -- book count / book quantity
  physical_qty numeric(18,4),                      -- counted quantity (null = not counted yet)
  variance_qty numeric(18,4) generated always as (physical_qty - book_qty) stored,
  uom text not null default '',                    -- free/custom unit of measurement
  cost numeric(18,2), wdv numeric(18,2),           -- fixed assets (nullable for inventory)
  purchase_date date,
  -- Where it should be / where it was found
  location text not null default '',
  warehouse text not null default '',
  rack text not null default '', bin text not null default '',
  actual_location text not null default '',
  actual_warehouse text not null default '',
  -- Identification
  serial_no text not null default '',
  batch_no text not null default '',
  expiry_date date,
  barcode text not null default '',                -- client barcode as recorded
  qr_tag_id text not null default '',              -- stable VerifySuite QR tag id
  department text not null default '', custodian text not null default '',
  make_model text not null default '',
  -- Verification / counting outcome
  status text not null default 'pending'
    check (status in ('pending','verified','found','not_found','damaged',
                      'location_mismatch','counted','shortage','excess',
                      'expired','obsolete','mismatch','recount_required')),
  condition text not null default '',
  exception_type text not null default ''
    check (exception_type in ('','shortage','excess','damaged','expired',
                              'obsolete','mismatch','not_found','other')),
  tagging_done boolean not null default false,
  selected_for_verification boolean not null default true,  -- sampling selection (all rows in 100% mode)
  selection_reason text not null default '',
  remarks text not null default '',
  is_excess boolean not null default false,        -- found on floor, not in register
  counts jsonb not null default '[]'::jsonb,       -- multiple/recount entries [{qty,by,at,note}]
  cut_off_ref text not null default '',            -- inventory cut-off document reference
  -- Photos: normalized in record_photos; `photos` is a trigger-maintained
  -- cache [{storage_path,caption}] so list/report queries stay simple.
  photos jsonb not null default '[]'::jsonb,
  has_photo boolean not null default false,
  -- Preserved client data (unlimited columns, any format)
  custom jsonb not null default '{}'::jsonb,
  source_row jsonb not null default '{}'::jsonb,
  -- Workflow / audit
  assignee_id uuid references public.team_members(id) on delete set null,
  verified_by uuid references public.profiles(id) on delete set null,
  verified_by_name text not null default '',
  verified_at timestamptz,
  last_change_reason text not null default '',     -- mandatory after verification (trigger)
  version integer not null default 1,              -- optimistic concurrency / offline conflicts
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists records_engagement_idx on public.records(engagement_id);
create index if not exists records_status_idx on public.records(engagement_id, status);
create index if not exists records_code_idx on public.records(engagement_id, code);
create index if not exists records_location_idx on public.records(engagement_id, warehouse, location);
create index if not exists records_barcode_idx on public.records(engagement_id, barcode) where barcode <> '';
create unique index if not exists records_qr_tag_uidx on public.records(engagement_id, qr_tag_id)
  where qr_tag_id <> '';
create index if not exists records_custom_gin on public.records using gin (custom);
alter table public.records add column if not exists selected_for_verification boolean not null default true;
alter table public.records add column if not exists selection_reason text not null default '';
create index if not exists records_selected_idx on public.records(engagement_id)
  where selected_for_verification;
drop trigger if exists records_updated_at on public.records;
create trigger records_updated_at before update on public.records
  for each row execute function public.set_updated_at();

create table if not exists public.record_photos (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.records(id) on delete cascade,
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  storage_path text not null,                      -- asset-photos bucket: <engagement_id>/<record_id>/<file>
  caption text not null default '',
  uploaded_by uuid references public.profiles(id) on delete set null,
  uploaded_by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists record_photos_record_idx on public.record_photos(record_id);
create index if not exists record_photos_engagement_idx on public.record_photos(engagement_id);

-- ----------------------------------------------------------------------------
-- 5. Client confirmations (daily / location-wise / final) — locked snapshots
-- ----------------------------------------------------------------------------
create table if not exists public.client_confirmations (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  scope text not null check (scope in ('daily','location','final')),
  confirmation_date date not null default current_date,
  location text not null default '',
  warehouse text not null default '',
  declaration text not null,                       -- exact wording shown to the representative
  declaration_version text not null default '1.0',
  snapshot jsonb not null default '{}'::jsonb,     -- frozen totals / variances at confirmation
  snapshot_hash text not null default '',
  representative_name text not null check (length(trim(representative_name)) > 0),
  representative_designation text not null default '',
  representative_company text not null default '',
  representative_email text not null default '',
  representative_phone text not null default '',
  signature_storage_path text not null
    check (length(trim(signature_storage_path)) > 0),  -- signatures bucket: client/<engagement_id>/...
  stamp_storage_path text not null default '',
  gps jsonb,                                       -- optional {lat,lng,accuracy,at}
  remarks text not null default '',
  status text not null default 'active'
    check (status in ('active','superseded','reconfirmation_required')),
  confirmed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists client_confirmations_engagement_idx
  on public.client_confirmations(engagement_id, scope, confirmation_date);

-- ----------------------------------------------------------------------------
-- 6. Partner signatories — pin_hash / pin_salt are SERVER-ONLY (see grants)
-- ----------------------------------------------------------------------------
create table if not exists public.partner_signatories (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references public.profiles(id) on delete set null,
  email text unique not null check (position('@' in email) > 1),
  full_name text not null check (length(trim(full_name)) > 0),
  designation text not null default 'Partner',
  membership_no text not null default '',
  signature_storage_path text not null default '', -- signatures bucket: partner/<profile_id>/...
  signature_size text not null default 'medium'
    check (signature_size in ('small','medium','large')),
  is_default boolean not null default false,
  is_active boolean not null default true,
  -- Server-only credential material. Never granted to API roles (section 13).
  pin_hash text,
  pin_salt text,
  pin_set_at timestamptz,
  pin_failed_attempts integer not null default 0,
  pin_last_failed_at timestamptz,
  pin_locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists partner_signatories_one_default
  on public.partner_signatories(is_default) where is_default and is_active;
drop trigger if exists partner_signatories_updated_at on public.partner_signatories;
create trigger partner_signatories_updated_at before update on public.partner_signatories
  for each row execute function public.set_updated_at();

-- Safe projection for the frontend (no PIN material, no lockout internals
-- beyond a boolean). The view predicate enforces the same domain/profile
-- gate as RLS; pin_set lets the UI prompt the partner to create a PIN.
create or replace view public.partner_signatories_safe as
  select id, profile_id, email, full_name, designation, membership_no,
         signature_storage_path, signature_size, is_default, is_active,
         (pin_hash is not null) as pin_set,
         (pin_locked_until is not null and pin_locked_until > now()) as pin_locked,
         created_at, updated_at
    from public.partner_signatories
   where public.app_can_read();

-- Forgot-PIN reset tokens. RLS enabled with NO policies and no grants:
-- only security-definer functions / the service role can touch this table.
-- Only the SHA-256 hash of the token is stored, never the token itself.
create table if not exists public.pin_reset_tokens (
  id uuid primary key default gen_random_uuid(),
  signatory_id uuid not null references public.partner_signatories(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  attempts integer not null default 0,
  requested_via text not null default 'email',     -- email OTP verified by Edge Function
  created_at timestamptz not null default now()
);
create index if not exists pin_reset_tokens_signatory_idx
  on public.pin_reset_tokens(signatory_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 7. Report signing — draft (awaiting) -> signed (partner + PIN + UDIN only)
-- ----------------------------------------------------------------------------
create table if not exists public.report_signing (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  signatory_id uuid not null references public.partner_signatories(id) on delete restrict,
  status text not null default 'awaiting_signature'
    check (status in ('awaiting_signature','signed','revoked','invalidated')),
  place text not null default '',
  report_date date,
  udin text check (udin is null or udin ~ '^[A-Z0-9]{18}$'),
  snapshot_hash text,                              -- server-computed at signing
  requested_by uuid references public.profiles(id) on delete set null,
  signed_by uuid references public.profiles(id) on delete set null,
  signed_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz,
  revoke_reason text not null default '',
  invalidated_at timestamptz,
  invalidated_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'signed' or (signed_at is not null and udin is not null
                                and snapshot_hash is not null))
);
-- At most one live (awaiting or signed) signing per engagement.
create unique index if not exists report_signing_one_live
  on public.report_signing(engagement_id)
  where status in ('awaiting_signature','signed');
create index if not exists report_signing_engagement_idx
  on public.report_signing(engagement_id, created_at desc);
drop trigger if exists report_signing_updated_at on public.report_signing;
create trigger report_signing_updated_at before update on public.report_signing
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Import mapping templates + audit log
-- ----------------------------------------------------------------------------
create table if not exists public.import_templates (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid references public.engagements(id) on delete cascade, -- null = reusable/global
  module text not null default 'fixed' check (module in ('fixed','inventory')),
  name text not null check (length(trim(name)) > 0),
  sheet_name text not null default '',
  header_row integer check (header_row is null or header_row >= 1),
  mapping jsonb not null default '{}'::jsonb,      -- client column -> record field / custom key
  report_columns jsonb not null default '[]'::jsonb,
  uom_map jsonb not null default '{}'::jsonb,
  is_shared boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists import_templates_updated_at on public.import_templates;
create trigger import_templates_updated_at before update on public.import_templates
  for each row execute function public.set_updated_at();

-- Append-only. No insert/update/delete policies for API roles: rows are
-- written by security-definer triggers/RPCs (or log_audit_event()).
-- detail must never contain a PIN; UDIN is recorded only as last 4 chars.
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  engagement_id uuid references public.engagements(id) on delete set null,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_email text not null default '',
  action text not null,
  entity_type text not null default '',
  entity_id text not null default '',
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_engagement_idx on public.audit_log(engagement_id, created_at desc);
create index if not exists audit_log_entity_idx on public.audit_log(entity_type, entity_id, created_at desc);


-- ----------------------------------------------------------------------------
-- 8b. Management actions (point 5), team attendance (point 6),
--     third-party confirmations (point 8)
--     Evidence attachments: private asset-photos bucket under
--     <engagement_id>/actions/<file> or <engagement_id>/third-party/<file>;
--     only the storage path + file name are stored here.
-- ----------------------------------------------------------------------------
create table if not exists public.management_actions (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  action text not null check (length(trim(action)) > 0),
  owner text not null default '',                 -- owner / responsible person
  due_date date,
  status text not null default 'open'
    check (status in ('open','in_progress','closed')),  -- 'overdue' is derived: status <> 'closed' and due_date < current_date
  source_ref text not null default '',            -- exception / record code it arose from
  closure_evidence_note text not null default '',
  closure_evidence_file_name text not null default '',
  closure_evidence_storage_path text not null default '',
  closed_date date,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists management_actions_engagement_idx
  on public.management_actions(engagement_id, status, due_date);
drop trigger if exists management_actions_updated_at on public.management_actions;
create trigger management_actions_updated_at before update on public.management_actions
  for each row execute function public.set_updated_at();

create table if not exists public.team_attendance (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  attendance_date date not null,
  member_name text not null check (length(trim(member_name)) > 0),
  role text not null default 'verifier',
  location text not null default '',
  check_in time, check_out time,
  remarks text not null default '',
  profile_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists team_attendance_engagement_idx
  on public.team_attendance(engagement_id, attendance_date);
drop trigger if exists team_attendance_updated_at on public.team_attendance;
create trigger team_attendance_updated_at before update on public.team_attendance
  for each row execute function public.set_updated_at();

create table if not exists public.third_party_confirmations (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  holder_type text not null default 'other'
    check (holder_type in ('job_worker','warehouse_keeper','transporter',
                           'customer','supplier','bank','other')),
  holder_name text not null check (length(trim(holder_name)) > 0),
  location text not null default '',
  contact_name text not null default '',
  contact_email text not null default '',
  contact_mobile text not null default '',
  items_description text not null default '',
  qty numeric(18,4), uom text not null default '',  -- free/custom UOM
  value numeric(18,2),
  requested_date date, received_date date,
  status text not null default 'not_requested'
    check (status in ('not_requested','requested','partially_received',
                      'received','not_received','waived')),
  evidence_note text not null default '',
  evidence_file_name text not null default '',
  evidence_storage_path text not null default '',
  follow_up_date date,
  follow_up_note text not null default '',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists third_party_confirmations_engagement_idx
  on public.third_party_confirmations(engagement_id, status, follow_up_date);
drop trigger if exists third_party_confirmations_updated_at on public.third_party_confirmations;
create trigger third_party_confirmations_updated_at before update on public.third_party_confirmations
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 9. Legacy tables (earlier fixed-asset-only frontend). Kept so an existing
--    deployment keeps working during migration; `records` is canonical for
--    VerifySuite. Drop these in a LATER migration once the frontend no
--    longer reads them — do not write new features against them.
-- ----------------------------------------------------------------------------
create table if not exists public.assets (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  asset_code text not null default '', category text not null default '',
  description text not null default '', purchase_date date,
  gross_block numeric, wdv numeric,
  location text not null default '', actual_location text not null default '',
  serial_no text not null default '', make_model text not null default '',
  department text not null default '', custodian text not null default '', qty numeric,
  extra jsonb not null default '{}'::jsonb,
  verify_status text not null default 'pending'
    check (verify_status in ('pending','found','not_found','damaged','location_mismatch')),
  condition text not null default '', tagging_done boolean not null default false,
  remarks text not null default '', verifier text not null default '', verified_at timestamptz,
  assignee_id uuid references public.team_members(id) on delete set null,
  is_excess boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists assets_engagement_idx on public.assets(engagement_id);
create table if not exists public.asset_photos (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.assets(id) on delete cascade,
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  storage_path text not null, caption text not null default '',
  uploaded_by text not null default '', created_at timestamptz not null default now()
);
create table if not exists public.verification_events (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.assets(id) on delete cascade,
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  event_type text not null default 'verification', detail text not null default '',
  actor text not null default '', created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 10. Triggers: module sync, change reason, invalidation, audit, photo cache
-- ----------------------------------------------------------------------------
create or replace function public.audit_write(
  p_engagement uuid, p_action text, p_entity_type text, p_entity_id text,
  p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log(engagement_id, actor_id, actor_email, action,
                               entity_type, entity_id, detail)
  values (p_engagement, auth.uid(), coalesce(public.app_current_email(), ''),
          p_action, p_entity_type, p_entity_id, coalesce(p_detail, '{}'::jsonb))
$$;

-- Invalidate a signed report + flag reconfirmation after data changes.
-- Runs inside the changing transaction; sets a GUC so the report_signing
-- guard trigger permits the status transition.
create or replace function public.invalidate_signing(p_engagement uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  -- Fast path (bulk imports): nothing signed/confirmed yet, nothing to do.
  if not exists (select 1 from public.report_signing
                  where engagement_id = p_engagement and status = 'signed')
     and not exists (select 1 from public.client_confirmations
                      where engagement_id = p_engagement
                        and status = 'active' and scope = 'final') then
    return;
  end if;
  perform set_config('app.signing_rpc', 'on', true);
  update public.report_signing
     set status = 'invalidated', invalidated_at = now(),
         invalidated_reason = p_reason
   where engagement_id = p_engagement and status = 'signed';
  if found then
    perform public.audit_write(p_engagement, 'report_signing_invalidated',
      'engagement', p_engagement::text, jsonb_build_object('reason', p_reason));
  end if;
  update public.client_confirmations
     set status = 'reconfirmation_required'
   where engagement_id = p_engagement and status = 'active' and scope = 'final';
  update public.engagements set reconfirmation_required = true
   where id = p_engagement
     and exists (select 1 from public.client_confirmations
                  where engagement_id = p_engagement
                    and status = 'reconfirmation_required');
end $$;

create or replace function public.records_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_module text;
begin
  select module into v_module from public.engagements where id = new.engagement_id;
  if v_module is null then raise exception 'engagement not found'; end if;
  new.module := v_module;  -- module always follows the engagement
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
    -- Mandatory reason for substantive changes after verification/counting.
    if (old.verified_at is not null or old.status <> 'pending')
       and (new.status, new.book_qty, new.physical_qty, new.uom, new.location,
            new.warehouse, new.actual_location, new.actual_warehouse,
            new.condition, new.exception_type, new.tagging_done, new.custom)
           is distinct from
           (old.status, old.book_qty, old.physical_qty, old.uom, old.location,
            old.warehouse, old.actual_location, old.actual_warehouse,
            old.condition, old.exception_type, old.tagging_done, old.custom)
       and length(trim(coalesce(new.last_change_reason, ''))) = 0 then
      raise exception 'A change reason is required after verification/counting';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists records_before_write on public.records;
create trigger records_before_write before insert or update on public.records
  for each row execute function public.records_before_write();

create or replace function public.records_after_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.audit_write(new.engagement_id, 'record_created', 'record',
      new.id::text, jsonb_build_object('code', new.code, 'status', new.status));
    perform public.invalidate_signing(new.engagement_id, 'Record added after signing');
    return new;
  elsif tg_op = 'UPDATE' then
    perform public.audit_write(new.engagement_id, 'record_updated', 'record',
      new.id::text, jsonb_build_object(
        'code', new.code, 'status_from', old.status, 'status_to', new.status,
        'book_qty', new.book_qty, 'physical_qty', new.physical_qty,
        'reason', new.last_change_reason, 'version', new.version));
    perform public.invalidate_signing(new.engagement_id, 'Record changed after signing');
    return new;
  else
    perform public.audit_write(old.engagement_id, 'record_deleted', 'record',
      old.id::text, jsonb_build_object('code', old.code));
    perform public.invalidate_signing(old.engagement_id, 'Record deleted after signing');
    return old;
  end if;
end $$;
drop trigger if exists records_after_change on public.records;
create trigger records_after_change after insert or update or delete on public.records
  for each row execute function public.records_after_change();

-- Maintain records.photos / has_photo cache from record_photos.
create or replace function public.record_photos_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_record uuid := coalesce(new.record_id, old.record_id);
begin
  update public.records r set
    photos = coalesce((select jsonb_agg(jsonb_build_object(
                          'id', p.id, 'storage_path', p.storage_path,
                          'caption', p.caption) order by p.created_at)
                         from public.record_photos p where p.record_id = r.id),
                      '[]'::jsonb),
    has_photo = exists (select 1 from public.record_photos p where p.record_id = r.id)
  where r.id = v_record;
  return coalesce(new, old);
end $$;
drop trigger if exists record_photos_sync on public.record_photos;
create trigger record_photos_sync after insert or update or delete on public.record_photos
  for each row execute function public.record_photos_sync();

-- Engagement guard: module is fixed once records exist; material edits
-- invalidate signing. (reconfirmation_required flips do not recurse:
-- invalidate_signing only touches engagements when a final confirmation
-- exists, and the after-update trigger ignores that column.)
create or replace function public.engagements_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.module is distinct from old.module
     and exists (select 1 from public.records where engagement_id = old.id) then
    raise exception 'Module cannot change after records are imported';
  end if;
  if new.review_status = 'locked_final' and old.review_status <> 'locked_final' then
    new.locked_at := now(); new.locked_by := auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists engagements_before_update on public.engagements;
create trigger engagements_before_update before update on public.engagements
  for each row execute function public.engagements_before_update();

create or replace function public.engagements_after_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.client_name, new.module, new.site, new.register_as_at, new.locations,
      new.report_date_type, new.report_period_from, new.report_period_to,
      new.report_period_label,
      new.client_contact_name, new.client_contact_designation,
      new.client_contact_email, new.client_contact_mobile,
      new.site_contact_name, new.site_contact_designation,
      new.site_contact_email, new.site_contact_mobile,
      new.visit_dates, new.report_due_date, new.billing_status, new.fees_amount,
      new.fees_remarks, new.site_access_notes,
      new.sampling_mode, new.sampling_method, new.materiality_threshold,
      new.sampling_coverage_percent, new.sampling_percent, new.sampling_size,
      new.sampling_seed, new.sampling_manual_codes, new.sampling_risk_note)
     is distinct from
     (old.client_name, old.module, old.site, old.register_as_at, old.locations,
      old.report_date_type, old.report_period_from, old.report_period_to,
      old.report_period_label,
      old.client_contact_name, old.client_contact_designation,
      old.client_contact_email, old.client_contact_mobile,
      old.site_contact_name, old.site_contact_designation,
      old.site_contact_email, old.site_contact_mobile,
      old.visit_dates, old.report_due_date, old.billing_status, old.fees_amount,
      old.fees_remarks, old.site_access_notes,
      old.sampling_mode, old.sampling_method, old.materiality_threshold,
      old.sampling_coverage_percent, old.sampling_percent, old.sampling_size,
      old.sampling_seed, old.sampling_manual_codes, old.sampling_risk_note)
     -- The one-time upgrade backfill (report_date_type null -> inferred value,
     -- wording unchanged) must not itself invalidate a signed report.
     and old.report_date_type is not null then
    perform public.invalidate_signing(new.id, 'Engagement details changed after signing');
  end if;
  if new.review_status is distinct from old.review_status then
    perform public.audit_write(new.id, 'review_status_changed', 'engagement',
      new.id::text, jsonb_build_object('from', old.review_status, 'to', new.review_status));
  end if;
  return new;
end $$;
drop trigger if exists engagements_after_update on public.engagements;
create trigger engagements_after_update after update on public.engagements
  for each row execute function public.engagements_after_update();

-- Management actions / attendance / third-party confirmations are report
-- content: audit every change and invalidate a signed report on any change.
create or replace function public.report_content_after_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_engagement uuid := coalesce(new.engagement_id, old.engagement_id);
begin
  perform public.audit_write(v_engagement,
    tg_table_name || '_' || lower(tg_op), tg_table_name,
    coalesce(new.id, old.id)::text, '{}'::jsonb);
  perform public.invalidate_signing(v_engagement,
    initcap(replace(tg_table_name, '_', ' ')) || ' changed after signing');
  return coalesce(new, old);
end $$;
drop trigger if exists management_actions_after_change on public.management_actions;
create trigger management_actions_after_change
  after insert or update or delete on public.management_actions
  for each row execute function public.report_content_after_change();
drop trigger if exists team_attendance_after_change on public.team_attendance;
create trigger team_attendance_after_change
  after insert or update or delete on public.team_attendance
  for each row execute function public.report_content_after_change();
drop trigger if exists third_party_confirmations_after_change on public.third_party_confirmations;
create trigger third_party_confirmations_after_change
  after insert or update or delete on public.third_party_confirmations
  for each row execute function public.report_content_after_change();

-- Client confirmations are immutable snapshots: only status may change
-- (supersede / reconfirmation flag), and only via reviewer/admin or trigger.
create or replace function public.client_confirmations_guard() returns trigger
language plpgsql as $$
begin
  if (new.engagement_id, new.scope, new.confirmation_date, new.location,
      new.warehouse, new.declaration, new.snapshot, new.snapshot_hash,
      new.representative_name, new.signature_storage_path, new.remarks)
     is distinct from
     (old.engagement_id, old.scope, old.confirmation_date, old.location,
      old.warehouse, old.declaration, old.snapshot, old.snapshot_hash,
      old.representative_name, old.signature_storage_path, old.remarks) then
    raise exception 'Client confirmations are locked snapshots and cannot be edited';
  end if;
  return new;
end $$;
drop trigger if exists client_confirmations_guard on public.client_confirmations;
create trigger client_confirmations_guard before update on public.client_confirmations
  for each row execute function public.client_confirmations_guard();

create or replace function public.client_confirmations_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.audit_write(new.engagement_id, 'client_confirmation', 'client_confirmation',
    new.id::text, jsonb_build_object('scope', new.scope, 'location', new.location,
      'warehouse', new.warehouse, 'representative', new.representative_name));
  if new.scope = 'final' then
    update public.engagements set reconfirmation_required = false where id = new.engagement_id;
  end if;
  return new;
end $$;
drop trigger if exists client_confirmations_after_insert on public.client_confirmations;
create trigger client_confirmations_after_insert after insert on public.client_confirmations
  for each row execute function public.client_confirmations_after_insert();

-- Partner signatory guard: non-admins (the partner themself) may update only
-- signature/designation-style fields, never identity/default/active flags.
-- PIN columns are additionally protected by column privileges + RPC-only.
create or replace function public.partner_signatories_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.email := lower(new.email);
  if tg_op = 'UPDATE' and not public.app_is_admin()
     and coalesce(current_setting('app.signing_rpc', true), '') <> 'on' then
    if (new.profile_id, new.email, new.membership_no, new.is_default, new.is_active)
       is distinct from
       (old.profile_id, old.email, old.membership_no, old.is_default, old.is_active) then
      raise exception 'Only an admin can change signatory identity/default/active fields';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists partner_signatories_guard on public.partner_signatories;
create trigger partner_signatories_guard before insert or update on public.partner_signatories
  for each row execute function public.partner_signatories_guard();

-- Report signing guard: status transitions to signed/revoked/invalidated
-- happen ONLY inside the security-definer RPCs / invalidation trigger,
-- which set app.signing_rpc='on' for the transaction. Direct client updates
-- may only edit draft fields while awaiting signature.
create or replace function public.report_signing_guard() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('app.signing_rpc', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'awaiting_signature' or new.signed_at is not null
       or new.udin is not null or new.snapshot_hash is not null then
      raise exception 'Use create_report_signing_draft(); signing is partner-only via sign_report()';
    end if;
  elsif tg_op = 'UPDATE' then
    if old.status <> 'awaiting_signature' or new.status <> 'awaiting_signature'
       or new.signed_at is not null or new.signed_by is not null
       or new.udin is not null or new.snapshot_hash is not null
       or new.engagement_id is distinct from old.engagement_id then
      raise exception 'Signed/revoked reports cannot be edited; use sign_report()/revoke_report_signing()';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists report_signing_guard on public.report_signing;
create trigger report_signing_guard before insert or update on public.report_signing
  for each row execute function public.report_signing_guard();

-- ----------------------------------------------------------------------------
-- 11. Snapshot hash + signing / PIN RPCs (security definer; return jsonb)
-- ----------------------------------------------------------------------------
-- Canonical hash of everything a signature covers. Internal: not granted to
-- API roles; exposed read-only via app_snapshot_hash() below.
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
     where c.engagement_id = p_engagement and c.status = 'active'), ''),
    'sha256'), 'hex')
$$;

create or replace function public.app_snapshot_hash(p_engagement uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if not public.app_can_read() then raise exception 'not authorised'; end if;
  return public.compute_snapshot_hash(p_engagement);
end $$;

-- Verify a partner PIN with lockout accounting. Internal helper: EXECUTE is
-- revoked from API roles so it cannot be used as a PIN oracle; only
-- sign_report / revoke / set_partner_pin call it. Returns jsonb, never
-- raises for a wrong PIN (so the failure counter commits).
create or replace function public.verify_partner_pin(p_signatory uuid, p_pin text)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare s public.partner_signatories%rowtype; v_attempts int;
begin
  select * into s from public.partner_signatories where id = p_signatory for update;
  if not found or not s.is_active then
    return jsonb_build_object('ok', false, 'error', 'signatory_not_found_or_inactive');
  end if;
  if s.pin_hash is null then
    return jsonb_build_object('ok', false, 'error', 'pin_not_set');
  end if;
  if s.pin_locked_until is not null and s.pin_locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'pin_locked',
                              'locked_until', s.pin_locked_until);
  end if;
  if p_pin is not null and crypt(p_pin, s.pin_hash) = s.pin_hash then
    perform set_config('app.signing_rpc', 'on', true);
    update public.partner_signatories
       set pin_failed_attempts = 0, pin_locked_until = null
     where id = s.id;
    return jsonb_build_object('ok', true);
  end if;
  v_attempts := s.pin_failed_attempts + 1;
  perform set_config('app.signing_rpc', 'on', true);
  update public.partner_signatories
     set pin_failed_attempts = v_attempts, pin_last_failed_at = now(),
         pin_locked_until = case when v_attempts >= 5
                                 then now() + interval '15 minutes' end
   where id = s.id;
  return jsonb_build_object('ok', false, 'error', 'wrong_pin',
    'attempts_remaining', greatest(0, 5 - v_attempts),
    'locked_until', case when v_attempts >= 5
                         then now() + interval '15 minutes' end);
end $$;

-- Shared identity gate: caller must BE this signatory and hold partner role.
create or replace function public.assert_signing_partner(p_signatory uuid)
returns public.partner_signatories language plpgsql stable
security definer set search_path = public as $$
declare s public.partner_signatories%rowtype;
begin
  select * into s from public.partner_signatories where id = p_signatory;
  if not found or not s.is_active then raise exception 'signatory not found or inactive'; end if;
  if not public.app_is_partner() then
    raise exception 'only a user with the partner role can sign';
  end if;
  if s.profile_id is distinct from auth.uid()
     or lower(s.email) is distinct from public.app_current_email() then
    raise exception 'only the selected signing partner can perform this action';
  end if;
  return s;
end $$;

-- Team members create the awaiting-signature draft (unsigned/watermarked).
create or replace function public.create_report_signing_draft(
  p_engagement uuid, p_signatory uuid, p_place text default '',
  p_report_date date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.app_can_write() then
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

-- THE signing action. Partner-only, own PIN, 18-character UDIN, snapshot
-- hash computed server-side. Returns jsonb; check `ok`.
create or replace function public.sign_report(
  p_signing uuid, p_pin text, p_udin text,
  p_place text default null, p_report_date date default null,
  p_expected_snapshot_hash text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r public.report_signing%rowtype; s public.partner_signatories%rowtype;
        v_udin text := upper(trim(coalesce(p_udin, '')));
        v_hash text; v_pin jsonb;
begin
  select * into r from public.report_signing where id = p_signing for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'signing_not_found'); end if;
  if r.status <> 'awaiting_signature' then
    return jsonb_build_object('ok', false, 'error', 'not_awaiting_signature',
                              'status', r.status);
  end if;
  begin
    s := public.assert_signing_partner(r.signatory_id);
  exception when others then
    perform public.audit_write(r.engagement_id, 'report_signing_denied',
      'report_signing', r.id::text, jsonb_build_object('reason', sqlerrm));
    return jsonb_build_object('ok', false, 'error', 'partner_only', 'message', sqlerrm);
  end;
  if v_udin !~ '^[A-Z0-9]{18}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_udin',
      'message', 'UDIN must be exactly 18 alphanumeric characters');
  end if;
  v_hash := public.compute_snapshot_hash(r.engagement_id);
  if p_expected_snapshot_hash is not null
     and p_expected_snapshot_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'data_changed_since_draft',
      'message', 'Engagement data changed; regenerate the draft report');
  end if;
  v_pin := public.verify_partner_pin(r.signatory_id, p_pin);
  if not (v_pin ->> 'ok')::boolean then
    perform public.audit_write(r.engagement_id, 'report_signing_pin_failed',
      'report_signing', r.id::text,
      jsonb_build_object('error', v_pin ->> 'error'));  -- never the PIN itself
    return v_pin;
  end if;
  perform set_config('app.signing_rpc', 'on', true);
  update public.report_signing
     set status = 'signed', udin = v_udin, snapshot_hash = v_hash,
         place = coalesce(nullif(trim(p_place), ''), place),
         report_date = coalesce(p_report_date, report_date),
         signed_by = auth.uid(), signed_at = now(),
         invalidated_at = null, invalidated_reason = ''
   where id = r.id;
  perform public.audit_write(r.engagement_id, 'report_signed', 'report_signing',
    r.id::text, jsonb_build_object('signatory', s.full_name,
      'membership_no', s.membership_no, 'udin_last4', right(v_udin, 4),
      'snapshot_hash', v_hash));
  return jsonb_build_object('ok', true, 'status', 'signed',
                            'snapshot_hash', v_hash, 'signed_at', now());
end $$;

-- Revocation also requires the signing partner + PIN + a reason.
create or replace function public.revoke_report_signing(
  p_signing uuid, p_pin text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r public.report_signing%rowtype; v_pin jsonb;
begin
  if length(trim(coalesce(p_reason, ''))) = 0 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  select * into r from public.report_signing where id = p_signing for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'signing_not_found'); end if;
  if r.status not in ('signed','awaiting_signature') then
    return jsonb_build_object('ok', false, 'error', 'not_revocable', 'status', r.status);
  end if;
  begin
    perform public.assert_signing_partner(r.signatory_id);
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'partner_only', 'message', sqlerrm);
  end;
  v_pin := public.verify_partner_pin(r.signatory_id, p_pin);
  if not (v_pin ->> 'ok')::boolean then
    perform public.audit_write(r.engagement_id, 'report_revoke_pin_failed',
      'report_signing', r.id::text, jsonb_build_object('error', v_pin ->> 'error'));
    return v_pin;
  end if;
  perform set_config('app.signing_rpc', 'on', true);
  update public.report_signing
     set status = 'revoked', revoked_by = auth.uid(), revoked_at = now(),
         revoke_reason = trim(p_reason)
   where id = r.id;
  perform public.audit_write(r.engagement_id, 'report_signing_revoked',
    'report_signing', r.id::text, jsonb_build_object('reason', trim(p_reason)));
  return jsonb_build_object('ok', true, 'status', 'revoked');
end $$;

-- Partner creates/changes their OWN PIN (6-10 digits). Changing requires the
-- current PIN. Stored only as bcrypt hash + salt; plaintext never persisted
-- or logged.
create or replace function public.set_partner_pin(
  p_new_pin text, p_current_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s public.partner_signatories%rowtype; v_salt text; v_pin jsonb;
begin
  if p_new_pin !~ '^[0-9]{6,10}$' then
    return jsonb_build_object('ok', false, 'error', 'pin_must_be_6_to_10_digits');
  end if;
  select * into s from public.partner_signatories
   where profile_id = auth.uid()
     and lower(email) = public.app_current_email() and is_active;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_a_registered_signatory');
  end if;
  if not public.app_is_partner() then
    return jsonb_build_object('ok', false, 'error', 'partner_only');
  end if;
  if s.pin_hash is not null then
    v_pin := public.verify_partner_pin(s.id, p_current_pin);
    if not (v_pin ->> 'ok')::boolean then return v_pin; end if;
  end if;
  v_salt := gen_salt('bf', 10);
  perform set_config('app.signing_rpc', 'on', true);
  update public.partner_signatories
     set pin_hash = crypt(p_new_pin, v_salt), pin_salt = v_salt,
         pin_set_at = now(), pin_failed_attempts = 0, pin_locked_until = null
   where id = s.id;
  perform public.audit_write(null,
    case when s.pin_hash is null then 'partner_pin_set' else 'partner_pin_changed' end,
    'partner_signatory', s.id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

-- Forgot PIN, step 1 — SERVER ONLY. Called by an Edge Function (service
-- role) AFTER it has verified an email OTP sent to the partner's registered
-- email. Returns the raw token to that trusted caller only, for emailing to
-- the partner; the database stores just its SHA-256 hash. EXECUTE is
-- revoked from anon/authenticated below.
create or replace function public.request_partner_pin_reset(p_signatory uuid)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare s public.partner_signatories%rowtype; v_token text;
begin
  select * into s from public.partner_signatories where id = p_signatory and is_active;
  if not found then return jsonb_build_object('ok', false, 'error', 'signatory_not_found'); end if;
  if (select count(*) from public.pin_reset_tokens
       where signatory_id = s.id and created_at > now() - interval '1 hour') >= 3 then
    return jsonb_build_object('ok', false, 'error', 'reset_rate_limited');
  end if;
  update public.pin_reset_tokens set used_at = now()
   where signatory_id = s.id and used_at is null;
  v_token := encode(gen_random_bytes(32), 'hex');
  insert into public.pin_reset_tokens(signatory_id, token_hash, expires_at)
  values (s.id, encode(digest(v_token, 'sha256'), 'hex'),
          now() + interval '30 minutes');
  perform public.audit_write(null, 'partner_pin_reset_requested',
    'partner_signatory', s.id::text, jsonb_build_object('via', 'registered_email'));
  return jsonb_build_object('ok', true, 'token', v_token, 'email', s.email,
                            'expires_in_minutes', 30);
end $$;

-- Forgot PIN, step 2 — the partner, signed in as themself, redeems the
-- emailed token once and sets a new PIN. Clears any lockout.
create or replace function public.reset_partner_pin_with_token(
  p_token text, p_new_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare t public.pin_reset_tokens%rowtype; v_salt text;
begin
  if p_new_pin !~ '^[0-9]{6,10}$' then
    return jsonb_build_object('ok', false, 'error', 'pin_must_be_6_to_10_digits');
  end if;
  if not public.app_is_partner() then
    return jsonb_build_object('ok', false, 'error', 'partner_only');
  end if;
  select * into t from public.pin_reset_tokens
   where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
   for update;
  if not found or t.used_at is not null or t.expires_at < now() then
    return jsonb_build_object('ok', false, 'error', 'invalid_or_expired_token');
  end if;
  if not exists (select 1 from public.partner_signatories
                  where id = t.signatory_id and profile_id = auth.uid()
                    and lower(email) = public.app_current_email() and is_active) then
    update public.pin_reset_tokens set attempts = attempts + 1 where id = t.id;
    return jsonb_build_object('ok', false, 'error', 'token_not_for_this_partner');
  end if;
  v_salt := gen_salt('bf', 10);
  perform set_config('app.signing_rpc', 'on', true);
  update public.partner_signatories
     set pin_hash = crypt(p_new_pin, v_salt), pin_salt = v_salt,
         pin_set_at = now(), pin_failed_attempts = 0, pin_locked_until = null
   where id = t.signatory_id;
  update public.pin_reset_tokens set used_at = now() where id = t.id;
  perform public.audit_write(null, 'partner_pin_reset_completed',
    'partner_signatory', t.signatory_id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

-- Admin role management (profiles.role is not directly client-updatable).
create or replace function public.admin_set_profile_role(
  p_profile uuid, p_role text, p_is_active boolean default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.app_is_admin() then
    return jsonb_build_object('ok', false, 'error', 'admin_only');
  end if;
  if p_role not in ('admin','partner','reviewer','verifier','viewer') then
    return jsonb_build_object('ok', false, 'error', 'invalid_role');
  end if;
  if p_profile = auth.uid() and p_role <> 'admin' then
    return jsonb_build_object('ok', false, 'error', 'cannot_demote_self');
  end if;
  update public.profiles
     set role = p_role, is_active = coalesce(p_is_active, is_active)
   where id = p_profile;
  if not found then return jsonb_build_object('ok', false, 'error', 'profile_not_found'); end if;
  perform public.audit_write(null, 'profile_role_changed', 'profile',
    p_profile::text, jsonb_build_object('role', p_role, 'is_active', p_is_active));
  return jsonb_build_object('ok', true);
end $$;

-- Frontend audit events that triggers cannot see (exports, sharing, backup).
create or replace function public.log_audit_event(
  p_engagement uuid, p_action text, p_detail jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.app_can_read() then
    return jsonb_build_object('ok', false, 'error', 'not_authorised');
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

-- Convenience summary for dashboards (RLS applies via security_invoker).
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
           as pending_third_party_confirmations
    from public.engagements e
    left join public.records r on r.engagement_id = e.id
   group by e.id, e.module, e.client_name, e.review_status, e.report_date_type,
            e.sampling_mode, e.sampling_method, e.report_due_date, e.billing_status;

-- ----------------------------------------------------------------------------
-- 12. Row Level Security
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.engagements enable row level security;
alter table public.team_members enable row level security;
alter table public.records enable row level security;
alter table public.record_photos enable row level security;
alter table public.client_confirmations enable row level security;
alter table public.partner_signatories enable row level security;
alter table public.pin_reset_tokens enable row level security;  -- no policies: server-only
alter table public.report_signing enable row level security;
alter table public.import_templates enable row level security;
alter table public.management_actions enable row level security;
alter table public.team_attendance enable row level security;
alter table public.third_party_confirmations enable row level security;
alter table public.audit_log enable row level security;
alter table public.assets enable row level security;
alter table public.asset_photos enable row level security;
alter table public.verification_events enable row level security;

-- Profiles: own row or admin reads; own full_name update; role via RPC only.
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (public.app_email_allowed() and (id = auth.uid() or public.app_is_admin()));
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid() and public.app_email_allowed())
  with check (id = auth.uid() and public.app_email_allowed());
drop policy if exists profiles_admin_write on public.profiles;

-- Engagements: all firm roles read; reviewer/partner/admin manage;
-- delete admin-only. Locked-final engagements reject record writes below.
drop policy if exists engagements_read on public.engagements;
create policy engagements_read on public.engagements for select to authenticated
  using (public.app_can_read());
drop policy if exists engagements_insert on public.engagements;
create policy engagements_insert on public.engagements for insert to authenticated
  with check (public.app_can_review());
drop policy if exists engagements_update on public.engagements;
create policy engagements_update on public.engagements for update to authenticated
  using (public.app_can_review()) with check (public.app_can_review());
drop policy if exists engagements_delete on public.engagements;
create policy engagements_delete on public.engagements for delete to authenticated
  using (public.app_is_admin());

drop policy if exists team_members_read on public.team_members;
create policy team_members_read on public.team_members for select to authenticated
  using (public.app_can_read());
drop policy if exists team_members_write on public.team_members;
create policy team_members_write on public.team_members for all to authenticated
  using (public.app_can_review()) with check (public.app_can_review());

-- Records: read all firm roles; write admin/partner/reviewer/verifier
-- unless the engagement is locked-final (then admin/partner only);
-- delete reviewer/partner/admin only.
drop policy if exists records_read on public.records;
create policy records_read on public.records for select to authenticated
  using (public.app_can_read());
drop policy if exists records_insert on public.records;
create policy records_insert on public.records for insert to authenticated
  with check (public.app_can_write() and exists (
    select 1 from public.engagements e where e.id = engagement_id
      and (e.review_status <> 'locked_final' or public.app_role() in ('admin','partner'))));
drop policy if exists records_update on public.records;
create policy records_update on public.records for update to authenticated
  using (public.app_can_write() and exists (
    select 1 from public.engagements e where e.id = engagement_id
      and (e.review_status <> 'locked_final' or public.app_role() in ('admin','partner'))))
  with check (public.app_can_write());
drop policy if exists records_delete on public.records;
create policy records_delete on public.records for delete to authenticated
  using (public.app_can_review());

drop policy if exists record_photos_read on public.record_photos;
create policy record_photos_read on public.record_photos for select to authenticated
  using (public.app_can_read());
drop policy if exists record_photos_insert on public.record_photos;
create policy record_photos_insert on public.record_photos for insert to authenticated
  with check (public.app_can_write());
drop policy if exists record_photos_update on public.record_photos;
create policy record_photos_update on public.record_photos for update to authenticated
  using (public.app_can_write()) with check (public.app_can_write());
drop policy if exists record_photos_delete on public.record_photos;
create policy record_photos_delete on public.record_photos for delete to authenticated
  using (public.app_can_review() or uploaded_by = auth.uid());

-- Client confirmations: insert by writers, read by firm roles, status-only
-- update by reviewers (guard trigger blocks content edits), delete admin.
drop policy if exists client_confirmations_read on public.client_confirmations;
create policy client_confirmations_read on public.client_confirmations
  for select to authenticated using (public.app_can_read());
drop policy if exists client_confirmations_insert on public.client_confirmations;
create policy client_confirmations_insert on public.client_confirmations
  for insert to authenticated with check (public.app_can_write());
drop policy if exists client_confirmations_update on public.client_confirmations;
create policy client_confirmations_update on public.client_confirmations
  for update to authenticated
  using (public.app_can_review()) with check (public.app_can_review());
drop policy if exists client_confirmations_delete on public.client_confirmations;
create policy client_confirmations_delete on public.client_confirmations
  for delete to authenticated using (public.app_is_admin());

-- Partner signatories: safe columns only (grants below). Admin manages the
-- roster; a partner may update their own signature fields (guard trigger
-- blocks identity changes). PIN columns are unreachable from the API.
drop policy if exists partner_signatories_read on public.partner_signatories;
create policy partner_signatories_read on public.partner_signatories
  for select to authenticated using (public.app_can_read());
drop policy if exists partner_signatories_insert on public.partner_signatories;
create policy partner_signatories_insert on public.partner_signatories
  for insert to authenticated with check (public.app_is_admin());
drop policy if exists partner_signatories_update on public.partner_signatories;
create policy partner_signatories_update on public.partner_signatories
  for update to authenticated
  using (public.app_is_admin() or profile_id = auth.uid())
  with check (public.app_is_admin() or profile_id = auth.uid());
drop policy if exists partner_signatories_delete on public.partner_signatories;
create policy partner_signatories_delete on public.partner_signatories
  for delete to authenticated using (public.app_is_admin());

-- Report signing: read by firm roles; drafts created via RPC (direct insert
-- of an unsigned draft is also allowed and guard-checked); draft fields
-- editable by writers while awaiting; delete admin-only and never signed.
drop policy if exists report_signing_read on public.report_signing;
create policy report_signing_read on public.report_signing
  for select to authenticated using (public.app_can_read());
drop policy if exists report_signing_insert on public.report_signing;
create policy report_signing_insert on public.report_signing
  for insert to authenticated
  with check (public.app_can_write() and status = 'awaiting_signature'
              and signed_at is null and udin is null and snapshot_hash is null);
drop policy if exists report_signing_update on public.report_signing;
create policy report_signing_update on public.report_signing
  for update to authenticated
  using (public.app_can_write() and status = 'awaiting_signature')
  with check (public.app_can_write() and status = 'awaiting_signature'
              and signed_at is null and udin is null and snapshot_hash is null);
drop policy if exists report_signing_delete on public.report_signing;
create policy report_signing_delete on public.report_signing
  for delete to authenticated
  using (public.app_is_admin() and status <> 'signed');

drop policy if exists import_templates_read on public.import_templates;
create policy import_templates_read on public.import_templates
  for select to authenticated using (public.app_can_read());
drop policy if exists import_templates_insert on public.import_templates;
create policy import_templates_insert on public.import_templates
  for insert to authenticated with check (public.app_can_write());
drop policy if exists import_templates_update on public.import_templates;
create policy import_templates_update on public.import_templates
  for update to authenticated
  using (public.app_can_review() or created_by = auth.uid())
  with check (public.app_can_write());
drop policy if exists import_templates_delete on public.import_templates;
create policy import_templates_delete on public.import_templates
  for delete to authenticated
  using (public.app_can_review() or created_by = auth.uid());

-- Audit log: read-only for firm roles; written only by definer functions.
drop policy if exists audit_log_read on public.audit_log;
create policy audit_log_read on public.audit_log
  for select to authenticated using (public.app_can_read());

-- Management actions / attendance / third-party confirmations: same role
-- model as records — firm roles read, writers insert/update, reviewers delete.
do $$
declare t text;
begin
  foreach t in array array['management_actions','team_attendance','third_party_confirmations'] loop
    execute format('drop policy if exists %I_read on public.%I', t, t);
    execute format('create policy %I_read on public.%I for select to authenticated using (public.app_can_read())', t, t);
    execute format('drop policy if exists %I_insert on public.%I', t, t);
    execute format('create policy %I_insert on public.%I for insert to authenticated with check (public.app_can_write())', t, t);
    execute format('drop policy if exists %I_update on public.%I', t, t);
    execute format('create policy %I_update on public.%I for update to authenticated using (public.app_can_write()) with check (public.app_can_write())', t, t);
    execute format('drop policy if exists %I_delete on public.%I', t, t);
    execute format('create policy %I_delete on public.%I for delete to authenticated using (public.app_can_review())', t, t);
  end loop;
end $$;

-- Legacy tables: same domain+role gate as before.
do $$
declare t text;
begin
  foreach t in array array['assets','asset_photos','verification_events'] loop
    execute format('drop policy if exists %I_read on public.%I', t, t);
    execute format('create policy %I_read on public.%I for select to authenticated using (public.app_can_read())', t, t);
    execute format('drop policy if exists %I_insert on public.%I', t, t);
    execute format('create policy %I_insert on public.%I for insert to authenticated with check (public.app_can_write())', t, t);
    execute format('drop policy if exists %I_update on public.%I', t, t);
    execute format('create policy %I_update on public.%I for update to authenticated using (public.app_can_write()) with check (public.app_can_write())', t, t);
    execute format('drop policy if exists %I_delete on public.%I', t, t);
    execute format('create policy %I_delete on public.%I for delete to authenticated using (public.app_can_review())', t, t);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 13. Privileges (defence in depth on top of RLS)
-- ----------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

grant select, insert, update, delete on
  public.engagements, public.team_members, public.records,
  public.record_photos, public.client_confirmations, public.report_signing,
  public.import_templates, public.management_actions, public.team_attendance,
  public.third_party_confirmations, public.assets, public.asset_photos,
  public.verification_events
  to authenticated;
grant select on public.audit_log, public.engagement_summary to authenticated;
-- Profiles: read + own-name update only; role changes go through the RPC.
revoke insert, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
revoke update on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;
-- Partner signatories: COLUMN-level grants — pin_hash, pin_salt and lockout
-- internals are never exposed to the API. `select *` will fail by design;
-- select explicit safe columns or use partner_signatories_safe.
revoke all on public.partner_signatories from authenticated, anon;
grant select (id, profile_id, email, full_name, designation, membership_no,
              signature_storage_path, signature_size, is_default, is_active,
              created_at, updated_at)
  on public.partner_signatories to authenticated;
grant insert (profile_id, email, full_name, designation, membership_no,
              signature_storage_path, signature_size, is_default, is_active)
  on public.partner_signatories to authenticated;
grant update (full_name, designation, membership_no, signature_storage_path,
              signature_size, is_default, is_active, profile_id, email)
  on public.partner_signatories to authenticated;
grant delete on public.partner_signatories to authenticated;  -- RLS: admin only
grant select on public.partner_signatories_safe to authenticated;
-- Reset tokens: no API access at all.
revoke all on public.pin_reset_tokens from authenticated, anon;
grant usage, select on sequence public.audit_log_id_seq to authenticated;

-- Function EXECUTE: client RPCs for authenticated only; internal helpers
-- and the PIN-reset issuer are NOT callable from the browser.
revoke execute on function
  public.compute_snapshot_hash(uuid),
  public.verify_partner_pin(uuid, text),
  public.assert_signing_partner(uuid),
  public.audit_write(uuid, text, text, text, jsonb),
  public.invalidate_signing(uuid, text),
  public.report_content_after_change(),
  public.request_partner_pin_reset(uuid)
  from public, anon, authenticated;
grant execute on function public.request_partner_pin_reset(uuid) to service_role;
revoke execute on function
  public.app_snapshot_hash(uuid),
  public.create_report_signing_draft(uuid, uuid, text, date),
  public.sign_report(uuid, text, text, text, date, text),
  public.revoke_report_signing(uuid, text, text),
  public.set_partner_pin(text, text),
  public.reset_partner_pin_with_token(text, text),
  public.admin_set_profile_role(uuid, text, boolean),
  public.log_audit_event(uuid, text, jsonb)
  from public, anon;
grant execute on function
  public.app_snapshot_hash(uuid),
  public.create_report_signing_draft(uuid, uuid, text, date),
  public.sign_report(uuid, text, text, text, date, text),
  public.revoke_report_signing(uuid, text, text),
  public.set_partner_pin(text, text),
  public.reset_partner_pin_with_token(text, text),
  public.admin_set_profile_role(uuid, text, boolean),
  public.log_audit_event(uuid, text, jsonb)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 14. Private storage buckets + policies
--   asset-photos:  <engagement_id>/<record_id>/<photo_id>.jpg
--   signatures:    partner/<profile_id>/<file>   (owner-partner only)
--                  client/<engagement_id>/<file> (client rep signature/stamp)
-- ----------------------------------------------------------------------------
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('asset-photos', 'asset-photos', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif']),
       ('signatures', 'signatures', false, 5242880,
        array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists asset_photos_read on storage.objects;
create policy asset_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'asset-photos' and public.app_can_read());
drop policy if exists asset_photos_insert on storage.objects;
create policy asset_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'asset-photos' and public.app_can_write());
drop policy if exists asset_photos_update on storage.objects;
create policy asset_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'asset-photos' and public.app_can_write())
  with check (bucket_id = 'asset-photos' and public.app_can_write());
drop policy if exists asset_photos_delete on storage.objects;
create policy asset_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'asset-photos' and public.app_can_write());

-- Signatures: partner images are readable/writable ONLY by that partner, so
-- team members cannot download a signature and fabricate a signed report.
-- Client-representative signatures/stamps follow normal engagement access.
drop policy if exists signatures_read on storage.objects;
create policy signatures_read on storage.objects for select to authenticated
  using (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client' and public.app_can_read())));
drop policy if exists signatures_insert on storage.objects;
create policy signatures_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client' and public.app_can_write())));
drop policy if exists signatures_update on storage.objects;
create policy signatures_update on storage.objects for update to authenticated
  using (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client' and public.app_can_write())))
  with check (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client' and public.app_can_write())));
drop policy if exists signatures_delete on storage.objects;
create policy signatures_delete on storage.objects for delete to authenticated
  using (bucket_id = 'signatures' and (
    ((storage.foldername(name))[1] = 'partner'
       and (storage.foldername(name))[2] = auth.uid()::text
       and public.app_is_partner())
    or ((storage.foldername(name))[1] = 'client' and public.app_can_review())));

-- ============================================================================
-- Post-run checklist (see README.md for detail):
--   [ ] app_allowed_domains() contains the real firm domain (not the example)
--   [ ] Auth providers + redirect URLs configured; first admin promoted
--   [ ] Partner signatories created by admin; each partner sets their own PIN
--   [ ] Buckets asset-photos / signatures show as private
--   [ ] Acceptance tests in README.md pass with admin/partner/reviewer/
--       verifier/viewer + an outside-domain account
-- ============================================================================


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
