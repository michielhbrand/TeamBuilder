-- Phase 1 of docs/MULTI_TENANCY_PLAN.md: roles are enforced by the database.
--   member        read-only
--   admin, owner  read and write
-- Roles are read live from public.organization_members inside private helper functions. They are
-- never taken from JWT claims or user_metadata, so a removal applies on the next statement.
--
-- The previously published website keeps working: it only calls RPCs and tables that keep their
-- names and signatures, and every existing user is an owner or admin after the owner pre-step.

-- 1. Safety check. A deploy that would leave an organization without exactly one owner stops here.
do $$
declare
  v_bad text;
begin
  select string_agg(format('%s (%s owners)', o.name, x.owners), ', ')
  into v_bad
  from public.organizations as o
  join (
    select organization_id, count(*) filter (where role = 'owner') as owners
    from public.organization_members
    group by organization_id
  ) as x on x.organization_id = o.id
  where x.owners <> 1;

  if v_bad is not null then
    raise exception
      'Every organization with members must have exactly one owner before this migration runs. Offending organizations: %. See docs/MULTI_TENANCY_PLAN.md section 11.1.',
      v_bad;
  end if;
end;
$$;

-- 2. Organization columns used by the helpers and the later lifecycle phases.
alter table public.organizations
  add column created_by uuid references auth.users (id) on delete set null,
  add column deleted_at timestamptz,
  add column deleted_by uuid references auth.users (id) on delete set null,
  add column purge_after timestamptz;

alter table public.organizations
  add constraint organizations_name_check
    check (name = btrim(name) and char_length(name) between 2 and 80 and name !~ '[[:cntrl:]]'),
  add constraint organizations_deletion_check
    check ((deleted_at is null) = (purge_after is null));

-- 3. Exactly one owner. At most one is enforced here, losing the owner by the guard trigger below.
create unique index organization_members_one_owner_idx
  on public.organization_members (organization_id)
  where role = 'owner';

-- 4. Private helpers. The schema is not exposed through the Data API (see supabase/config.toml).
create schema if not exists private;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create function private.mfa_ok()
returns boolean
language sql
stable
set search_path = ''
as $$
  select true;
$$;

comment on function private.mfa_ok() is
  'Phase 4 replaces this with a session assurance check (aal2). Until then every session passes.';

create function private.org_role(p_organization_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.organization_members as m
  join public.organizations as o on o.id = m.organization_id
  where m.organization_id = p_organization_id
    and m.user_id = (select auth.uid())
    and o.deleted_at is null;
$$;

create function private.is_org_reader(p_organization_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(private.org_role(p_organization_id) is not null, false) and private.mfa_ok();
$$;

create function private.is_org_writer(p_organization_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(private.org_role(p_organization_id) in ('owner', 'admin'), false)
    and private.mfa_ok();
$$;

create function private.is_org_admin(p_organization_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(private.org_role(p_organization_id) in ('owner', 'admin'), false)
    and private.mfa_ok();
$$;

comment on function private.is_org_writer(uuid) is
  'Data writes. Same set as is_org_admin today; kept separate so they can diverge.';

create function private.can_use_storage_object(p_bucket text, p_name text, p_mode text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    case
      when p_bucket = 'cvs' then (
        select case p_mode
          when 'read' then private.is_org_reader(a.organization_id)
          when 'write' then private.is_org_writer(a.organization_id)
            and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/cv\.pdf$'
          when 'delete' then private.is_org_writer(a.organization_id)
          else false
        end
        from public.applicants as a
        where a.id::text = split_part(p_name, '/', 1)
      )
      when p_bucket = 'job-specs' then (
        select case p_mode
          when 'read' then private.is_org_reader(b.organization_id)
          when 'write' then private.is_org_writer(b.organization_id)
            and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/job-spec\.pdf$'
          when 'delete' then private.is_org_writer(b.organization_id)
          else false
        end
        from public.boards as b
        where b.id::text = split_part(p_name, '/', 1)
      )
      else false
    end,
    false
  );
$$;

comment on function private.can_use_storage_object(text, text, text) is
  'Modes: read, write (strict object name, insert and update), delete. Unknown buckets and modes deny.';

revoke all on function private.mfa_ok() from public, anon;
revoke all on function private.org_role(uuid) from public, anon;
revoke all on function private.is_org_reader(uuid) from public, anon;
revoke all on function private.is_org_writer(uuid) from public, anon;
revoke all on function private.is_org_admin(uuid) from public, anon;
revoke all on function private.can_use_storage_object(text, text, text) from public, anon;

grant execute on function private.mfa_ok() to authenticated, service_role;
grant execute on function private.org_role(uuid) to authenticated, service_role;
grant execute on function private.is_org_reader(uuid) to authenticated, service_role;
grant execute on function private.is_org_writer(uuid) to authenticated, service_role;
grant execute on function private.is_org_admin(uuid) to authenticated, service_role;
grant execute on function private.can_use_storage_object(text, text, text)
  to authenticated, service_role;

-- 5. Append-only audit log of membership changes. It has no foreign key to organizations so the
-- history survives a purge. Clients may read it (admins and owners only) but never write it.
create table public.organization_audit_log (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  actor_id uuid,
  actor_role text not null,
  action text not null,
  target_user_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint organization_audit_log_action_check check (action ~ '^[a-z_]{3,40}$')
);

create index organization_audit_log_organization_idx
  on public.organization_audit_log (organization_id, created_at desc);

alter table public.organization_audit_log enable row level security;

create policy "Organization admins can read the audit log"
  on public.organization_audit_log for select to authenticated
  using (private.is_org_admin(organization_id));

revoke all on table public.organization_audit_log from anon, authenticated;
grant select on table public.organization_audit_log to authenticated;
revoke all on table public.organization_audit_log from service_role;
grant select, insert on table public.organization_audit_log to service_role;

create function private.protect_audit_log()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The audit log is append-only';
end;
$$;

create trigger organization_audit_log_no_change
  before update or delete on public.organization_audit_log
  for each row execute function private.protect_audit_log();

create trigger organization_audit_log_no_truncate
  before truncate on public.organization_audit_log
  for each statement execute function private.protect_audit_log();

-- 6. Membership guard. Operators who really must change an owner (for example an owner who left)
-- run `set local teambuilder.allow_owner_change = 'on'` inside one transaction; the audit
-- trigger below still records the change. The organization purge (cascade) always passes.
create function private.guard_organization_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('teambuilder.allow_owner_change', true), '') = 'on' then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then
    if old.role = 'owner'
      and exists (select 1 from public.organizations where id = old.organization_id) then
      raise exception 'The owner cannot be removed. Transfer ownership first.';
    end if;

    return old;
  end if;

  if new.organization_id is distinct from old.organization_id
    or new.user_id is distinct from old.user_id then
    raise exception 'A membership cannot be moved to another organization or user';
  end if;

  if old.role = 'owner' and new.role <> 'owner' then
    raise exception 'The owner cannot be demoted. Transfer ownership first.';
  end if;

  return new;
end;
$$;

create trigger organization_members_guard
  before update or delete on public.organization_members
  for each row execute function private.guard_organization_members();

create function private.audit_organization_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role text := coalesce(auth.jwt() ->> 'role', session_user);
begin
  if tg_op = 'INSERT' then
    insert into public.organization_audit_log
      (organization_id, actor_id, actor_role, action, target_user_id, detail)
    values
      (new.organization_id, auth.uid(), v_actor_role, 'member_added', new.user_id,
       jsonb_build_object('role', new.role));
    return new;
  end if;

  if tg_op = 'DELETE' then
    insert into public.organization_audit_log
      (organization_id, actor_id, actor_role, action, target_user_id, detail)
    values
      (old.organization_id, auth.uid(), v_actor_role, 'member_removed', old.user_id,
       jsonb_build_object('role', old.role));
    return old;
  end if;

  if new.role is distinct from old.role then
    insert into public.organization_audit_log
      (organization_id, actor_id, actor_role, action, target_user_id, detail)
    values
      (new.organization_id, auth.uid(), v_actor_role, 'member_role_changed', new.user_id,
       jsonb_build_object('from', old.role, 'to', new.role));
  end if;

  return new;
end;
$$;

create trigger organization_members_audit
  after insert or update or delete on public.organization_members
  for each row execute function private.audit_organization_members();

revoke all on function private.protect_audit_log() from public, anon, authenticated;
revoke all on function private.guard_organization_members() from public, anon, authenticated;
revoke all on function private.audit_organization_members() from public, anon, authenticated;

-- 7. Row level security: readers read, writers write. A deleted organization has no role.
drop policy "Organization members can read boards" on public.boards;
drop policy "Organization members can insert boards" on public.boards;
drop policy "Organization members can update boards" on public.boards;
drop policy "Organization members can delete boards" on public.boards;

create policy "Organization readers can read boards"
  on public.boards for select to authenticated
  using (private.is_org_reader(organization_id));
create policy "Organization writers can insert boards"
  on public.boards for insert to authenticated
  with check (private.is_org_writer(organization_id));
create policy "Organization writers can update boards"
  on public.boards for update to authenticated
  using (private.is_org_writer(organization_id))
  with check (private.is_org_writer(organization_id));
create policy "Organization writers can delete boards"
  on public.boards for delete to authenticated
  using (private.is_org_writer(organization_id));

drop policy "Organization members can read board columns" on public.board_columns;
drop policy "Organization members can insert board columns" on public.board_columns;
drop policy "Organization members can update board columns" on public.board_columns;
drop policy "Organization members can delete board columns" on public.board_columns;

create policy "Organization readers can read board columns"
  on public.board_columns for select to authenticated
  using (private.is_org_reader(organization_id));
create policy "Organization writers can insert board columns"
  on public.board_columns for insert to authenticated
  with check (private.is_org_writer(organization_id));
create policy "Organization writers can update board columns"
  on public.board_columns for update to authenticated
  using (private.is_org_writer(organization_id))
  with check (private.is_org_writer(organization_id));
create policy "Organization writers can delete board columns"
  on public.board_columns for delete to authenticated
  using (private.is_org_writer(organization_id));

drop policy "Organization members can read applicants" on public.applicants;
drop policy "Organization members can insert applicants" on public.applicants;
drop policy "Organization members can update applicants" on public.applicants;
drop policy "Organization members can delete applicants" on public.applicants;

create policy "Organization readers can read applicants"
  on public.applicants for select to authenticated
  using (private.is_org_reader(organization_id));
create policy "Organization writers can insert applicants"
  on public.applicants for insert to authenticated
  with check (private.is_org_writer(organization_id));
create policy "Organization writers can update applicants"
  on public.applicants for update to authenticated
  using (private.is_org_writer(organization_id))
  with check (private.is_org_writer(organization_id));
create policy "Organization writers can delete applicants"
  on public.applicants for delete to authenticated
  using (private.is_org_writer(organization_id));

drop policy "Organization members can read applicant events" on public.applicant_events;
create policy "Organization readers can read applicant events"
  on public.applicant_events for select to authenticated
  using (private.is_org_reader(organization_id));

drop policy "Organization members can read applicant notes" on public.applicant_notes;
drop policy "Organization members can insert applicant notes" on public.applicant_notes;
create policy "Organization readers can read applicant notes"
  on public.applicant_notes for select to authenticated
  using (private.is_org_reader(organization_id));
create policy "Organization writers can insert applicant notes"
  on public.applicant_notes for insert to authenticated
  with check (private.is_org_writer(organization_id) and author_id = (select auth.uid()));

drop policy "Organization members can read applicant fit analyses" on public.applicant_fit_analyses;
create policy "Organization readers can read applicant fit analyses"
  on public.applicant_fit_analyses for select to authenticated
  using (private.is_org_reader(organization_id));

drop policy "Organization members can read board requirement sets" on public.board_requirement_sets;
create policy "Organization readers can read board requirement sets"
  on public.board_requirement_sets for select to authenticated
  using (private.is_org_reader(organization_id));

drop policy "Organization members can read hiring monthly" on public.hiring_monthly;
create policy "Organization readers can read hiring monthly"
  on public.hiring_monthly for select to authenticated
  using (private.is_org_reader(organization_id));

drop policy "Organization members can read hire history" on public.hire_history;
create policy "Organization readers can read hire history"
  on public.hire_history for select to authenticated
  using (private.is_org_reader(organization_id));

-- Organization names stay visible to every member of a live organization, regardless of MFA,
-- so the app can still show the organization while it asks for a second factor.
drop policy "Organization members can read organizations" on public.organizations;
create policy "Organization members can see their organizations"
  on public.organizations for select to authenticated
  using (private.org_role(id) is not null);

-- 8. Storage. Object names are strict (<uuid>/cv.pdf and <uuid>/job-spec.pdf) on insert and update.
drop policy "Organization members can read applicant CVs" on storage.objects;
drop policy "Organization members can upload applicant CVs" on storage.objects;
drop policy "Organization members can update applicant CVs" on storage.objects;
drop policy "Organization members can delete applicant CVs" on storage.objects;
drop policy "Organization members can read job specs" on storage.objects;
drop policy "Organization members can upload job specs" on storage.objects;
drop policy "Organization members can update job specs" on storage.objects;
drop policy "Organization members can delete job specs" on storage.objects;

create policy "Organization readers can read applicant CVs"
  on storage.objects for select to authenticated
  using (bucket_id = 'cvs' and private.can_use_storage_object(bucket_id, name, 'read'));
create policy "Organization writers can upload applicant CVs"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'cvs' and private.can_use_storage_object(bucket_id, name, 'write'));
create policy "Organization writers can update applicant CVs"
  on storage.objects for update to authenticated
  using (bucket_id = 'cvs' and private.can_use_storage_object(bucket_id, name, 'delete'))
  with check (bucket_id = 'cvs' and private.can_use_storage_object(bucket_id, name, 'write'));
create policy "Organization writers can delete applicant CVs"
  on storage.objects for delete to authenticated
  using (bucket_id = 'cvs' and private.can_use_storage_object(bucket_id, name, 'delete'));

create policy "Organization readers can read job specs"
  on storage.objects for select to authenticated
  using (bucket_id = 'job-specs' and private.can_use_storage_object(bucket_id, name, 'read'));
create policy "Organization writers can upload job specs"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'job-specs' and private.can_use_storage_object(bucket_id, name, 'write'));
create policy "Organization writers can update job specs"
  on storage.objects for update to authenticated
  using (bucket_id = 'job-specs' and private.can_use_storage_object(bucket_id, name, 'delete'))
  with check (bucket_id = 'job-specs' and private.can_use_storage_object(bucket_id, name, 'write'));
create policy "Organization writers can delete job specs"
  on storage.objects for delete to authenticated
  using (bucket_id = 'job-specs' and private.can_use_storage_object(bucket_id, name, 'delete'));

-- 9. RPCs. Non-readers get "not found" so existence never leaks. Readers who are not writers get
-- an explicit permission error, because row level security alone would let a delete or update
-- "succeed" with zero rows and the app would believe it worked.
create or replace function public.create_board(
  p_organization_id uuid,
  p_name text,
  p_department text,
  p_deadline date,
  p_open_positions integer
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_board_id uuid;
begin
  if not private.is_org_reader(p_organization_id) then
    raise exception 'Organization not found';
  end if;

  if not private.is_org_writer(p_organization_id) then
    raise exception 'You do not have permission to change this organization'
      using errcode = '42501';
  end if;

  insert into public.boards (organization_id, name, department, deadline, open_positions)
  values (p_organization_id, p_name, p_department, p_deadline, p_open_positions)
  returning id into v_board_id;

  insert into public.board_columns (organization_id, board_id, name, position)
  values
    (p_organization_id, v_board_id, 'Applied', 0),
    (p_organization_id, v_board_id, 'Interview', 1),
    (p_organization_id, v_board_id, 'Offer', 2);

  return v_board_id;
end;
$$;

create or replace function public.add_board_column(
  p_board_id uuid,
  p_name text
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_organization_id uuid;
  v_position integer;
  v_column_id uuid;
begin
  select organization_id
  into v_organization_id
  from public.boards
  where id = p_board_id;

  if v_organization_id is null then
    raise exception 'Board not found';
  end if;

  if not private.is_org_writer(v_organization_id) then
    raise exception 'You do not have permission to change this organization'
      using errcode = '42501';
  end if;

  select coalesce(max(position) + 1, 0)
  into v_position
  from public.board_columns
  where board_id = p_board_id;

  insert into public.board_columns (organization_id, board_id, name, position)
  values (v_organization_id, p_board_id, p_name, v_position)
  returning id into v_column_id;

  return v_column_id;
end;
$$;

create or replace function public.delete_board_column(
  p_column_id uuid
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_board_id uuid;
  v_organization_id uuid;
  v_first_column_id uuid;
begin
  select board_id, organization_id
  into v_board_id, v_organization_id
  from public.board_columns
  where id = p_column_id;

  if v_board_id is null then
    raise exception 'Board column not found';
  end if;

  if not private.is_org_writer(v_organization_id) then
    raise exception 'You do not have permission to change this organization'
      using errcode = '42501';
  end if;

  select id
  into v_first_column_id
  from public.board_columns
  where board_id = v_board_id
  order by position asc
  limit 1;

  if v_first_column_id = p_column_id then
    raise exception 'The first board column cannot be deleted';
  end if;

  update public.applicants
  set column_id = v_first_column_id,
      step_entered_at = now()
  where column_id = p_column_id;

  delete from public.board_columns
  where id = p_column_id;
end;
$$;

create or replace function public.reorder_board_columns(
  p_board_id uuid,
  p_column_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_organization_id uuid;
  v_count integer;
  v_input_count integer;
  v_distinct_count integer;
  v_offset integer;
begin
  select organization_id
  into v_organization_id
  from public.boards
  where id = p_board_id;

  if v_organization_id is not null and not private.is_org_writer(v_organization_id) then
    raise exception 'You do not have permission to change this organization'
      using errcode = '42501';
  end if;

  select count(*)
  into v_count
  from public.board_columns
  where board_id = p_board_id;

  v_input_count := coalesce(array_length(p_column_ids, 1), 0);

  select count(distinct value)
  into v_distinct_count
  from unnest(p_column_ids) as columns(value);

  if v_count = 0 or v_input_count <> v_count or v_distinct_count <> v_count then
    raise exception 'Column list does not match board';
  end if;

  if exists (
    select 1
    from unnest(p_column_ids) as columns(value)
    where not exists (
      select 1
      from public.board_columns
      where board_id = p_board_id and id = columns.value
    )
  ) then
    raise exception 'Column list does not match board';
  end if;

  select coalesce(max(position), -1) + 1
  into v_offset
  from public.board_columns
  where board_id = p_board_id;

  update public.board_columns as column_row
  set position = v_offset + (ordering.ordinality)::integer
  from unnest(p_column_ids) with ordinality as ordering(id, ordinality)
  where column_row.id = ordering.id and column_row.board_id = p_board_id;

  update public.board_columns as column_row
  set position = (ordering.ordinality)::integer - 1
  from unnest(p_column_ids) with ordinality as ordering(id, ordinality)
  where column_row.id = ordering.id and column_row.board_id = p_board_id;
end;
$$;

create or replace function public.record_applicant_edit_event(p_applicant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_name text;
  v_board_id uuid;
  v_organization_id uuid;
  v_applicant_name text;
begin
  if v_actor_id is null then
    raise exception 'Authentication is required to record an edit event';
  end if;

  select applicant.board_id, board.organization_id, applicant.full_name
  into v_board_id, v_organization_id, v_applicant_name
  from public.applicants as applicant
  join public.boards as board on board.id = applicant.board_id
  where applicant.id = p_applicant_id;

  if v_board_id is null
    or v_organization_id is null
    or not private.is_org_reader(v_organization_id) then
    raise exception 'Applicant not found';
  end if;

  if not private.is_org_writer(v_organization_id) then
    raise exception 'You do not have permission to change this organization'
      using errcode = '42501';
  end if;

  v_actor_name := coalesce(
    nullif(trim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
    nullif(trim(auth.jwt() ->> 'email'), ''),
    'A teammate'
  );

  insert into public.applicant_events (
    organization_id,
    board_id,
    applicant_id,
    actor_id,
    actor_name,
    action,
    message
  )
  values (
    v_organization_id,
    v_board_id,
    p_applicant_id,
    v_actor_id,
    v_actor_name,
    'edited',
    v_actor_name || ' has edited ' || v_applicant_name || '''s profile details'
  );
end;
$$;

-- 10. The old public helpers are replaced by the private ones. Dropping them fails loudly if any
-- policy or function still depends on them.
drop function public.is_org_member(uuid);
drop function public.is_org_admin(uuid);
drop function public.can_access_cv_object(text);
drop function public.can_access_job_spec_object(text);
