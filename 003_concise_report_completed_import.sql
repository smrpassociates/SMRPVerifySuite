-- SMRP VerifySuite 003: concise final report toggle + Import Completed
-- Verification (completed Excel/CSV or paper photo/PDF via OCR queue).
-- Idempotent; run after 001_schema.sql and 002_firm_analytics_roles.sql.
-- Nothing from a completed-verification batch is applied to records until a
-- reviewer accepts rows and confirms apply (apply_completed_import RPC).

alter table public.engagements
  add column if not exists include_detailed_annexures boolean not null default false;
comment on column public.engagements.include_detailed_annexures is
  'PDF/Word detailed annexures toggle. Default false = concise report '
  '(cover, executive summary, 3 draft / 4 important final graphs, serious exceptions '
  '& actions, client confirmation, partner sign-off). Excel always detailed.';

create table if not exists public.completed_import_batches (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  source_kind text not null check (source_kind in ('excel','csv','paper_photo','pdf','ocr_text','manual')),
  file_name text not null,
  file_type text not null default '',
  file_size bigint not null default 0,
  source_storage_path text,  -- completed-import-sources/<engagement_id>/<batch_id>/<file>
  status text not null default 'review'
    check (status in ('review','ocr_queued','applied','discarded')),
  ocr_status text not null default 'not_required'
    check (ocr_status in ('not_required','queued','processing','done','failed','manual')),
  ocr_text text,
  ocr_confidence numeric,
  mapping jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  applied_by uuid references public.profiles(id),
  applied_at timestamptz,
  apply_note text not null default ''
);
create index if not exists completed_import_batches_eng_idx
  on public.completed_import_batches(engagement_id, created_at desc);

create table if not exists public.completed_import_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.completed_import_batches(id) on delete cascade,
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  source_row int not null,
  raw jsonb not null default '{}'::jsonb,
  code text not null default '', name text not null default '',
  serial text not null default '', batch text not null default '',
  physical_qty numeric, status text not null default 'pending',
  location text not null default '', warehouse text not null default '',
  remarks text not null default '', verifier text not null default '',
  verified_date text not null default '', tagging boolean,
  matched_record_id uuid references public.records(id) on delete set null,
  match_candidates jsonb not null default '[]'::jsonb,
  confidence int not null default 0 check (confidence between 0 and 100),
  uncertain boolean not null default true,
  uncertainty_reasons jsonb not null default '[]'::jsonb,
  decision text not null default 'pending'
    check (decision in ('pending','accepted','rejected')),
  corrected boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists completed_import_rows_batch_idx
  on public.completed_import_rows(batch_id, source_row);

alter table public.completed_import_batches enable row level security;
alter table public.completed_import_rows enable row level security;

drop policy if exists completed_batches_read on public.completed_import_batches;
create policy completed_batches_read on public.completed_import_batches
  for select to authenticated
  using (public.app_can_access_engagement(engagement_id));
drop policy if exists completed_batches_write on public.completed_import_batches;
create policy completed_batches_write on public.completed_import_batches
  for all to authenticated
  using (public.app_is_broad() or public.app_can_review_engagement(engagement_id))
  with check (public.app_is_broad() or public.app_can_review_engagement(engagement_id));

drop policy if exists completed_rows_read on public.completed_import_rows;
create policy completed_rows_read on public.completed_import_rows
  for select to authenticated
  using (public.app_can_access_engagement(engagement_id));
drop policy if exists completed_rows_write on public.completed_import_rows;
create policy completed_rows_write on public.completed_import_rows
  for all to authenticated
  using (public.app_is_broad() or public.app_can_review_engagement(engagement_id))
  with check (public.app_is_broad() or public.app_can_review_engagement(engagement_id));

-- Private source retention bucket: <engagement_id>/<batch_id>/<file name>
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('completed-import-sources','completed-import-sources',false,26214400,
  array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel','text/csv','application/pdf',
        'image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

drop policy if exists completed_sources_read on storage.objects;
create policy completed_sources_read on storage.objects for select to authenticated
  using (bucket_id='completed-import-sources'
    and public.app_can_access_engagement(public.app_uuid_or_null((storage.foldername(name))[1])));
drop policy if exists completed_sources_write on storage.objects;
create policy completed_sources_write on storage.objects for insert to authenticated
  with check (bucket_id='completed-import-sources'
    and (public.app_is_broad()
      or public.app_can_review_engagement(public.app_uuid_or_null((storage.foldername(name))[1]))));
drop policy if exists completed_sources_delete on storage.objects;
create policy completed_sources_delete on storage.objects for delete to authenticated
  using (bucket_id='completed-import-sources' and public.app_is_broad());

-- Confirm-apply: accepted+matched rows only, reviewer/broad only, audited.
-- Records table column names follow 001_schema.sql; if the live wiring
-- renames columns, update this function in the same migration.
create or replace function public.apply_completed_import(p_batch uuid, p_note text default '')
returns int language plpgsql security definer set search_path = public as $$
declare v_eng uuid; v_count int;
begin
  select engagement_id into v_eng from public.completed_import_batches
   where id = p_batch and status <> 'applied';
  if v_eng is null then raise exception 'Batch not found or already applied'; end if;
  if not (public.app_is_broad() or public.app_can_review_engagement(v_eng)) then
    raise exception 'Only reviewer/partner/admin can apply completed-verification imports';
  end if;
  update public.records r set
    physical_qty = coalesce(c.physical_qty, r.physical_qty),
    status = coalesce(nullif(c.status,''), r.status),
    location = coalesce(nullif(c.location,''), r.location),
    warehouse = coalesce(nullif(c.warehouse,''), r.warehouse),
    remarks = coalesce(nullif(c.remarks,''), r.remarks),
    tagging_done = coalesce(c.tagging, r.tagging_done),
    last_change_reason = 'Completed-verification import applied (reviewer confirmed)',
    updated_at = now()
  from public.completed_import_rows c
  where c.batch_id = p_batch and c.decision = 'accepted'
    and c.matched_record_id = r.id;
  get diagnostics v_count = row_count;
  update public.completed_import_batches
     set status='applied', applied_by=auth.uid(), applied_at=now(),
         apply_note=coalesce(p_note,'')
   where id = p_batch;
  insert into public.audit_log(engagement_id, actor_id, action, entity_type, entity_id, detail)
  values (v_eng, auth.uid(), 'completed_import_applied', 'completed_import_batch', p_batch::text,
          jsonb_build_object('accepted_rows', v_count, 'note', coalesce(p_note,'')));
  return v_count;
end $$;
revoke all on function public.apply_completed_import(uuid,text) from public, anon;
grant execute on function public.apply_completed_import(uuid,text) to authenticated;
