-- Multi-tenancy foundation. Every tenant table carries organization_id, RLS checks
-- membership, and composite foreign keys prevent cross-organization references.

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

create table public.organization_members (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member',
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id),
  constraint organization_members_role_check check (role in ('owner', 'admin', 'member'))
);

create index organization_members_user_idx
  on public.organization_members (user_id, organization_id);

create or replace function public.is_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members
    where organization_id = p_organization_id
      and user_id = auth.uid()
  );
$$;

create or replace function public.is_org_admin(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members
    where organization_id = p_organization_id
      and user_id = auth.uid()
      and role in ('owner', 'admin')
  );
$$;

alter table public.boards
  add column organization_id uuid references public.organizations (id) on delete cascade;
alter table public.board_columns add column organization_id uuid;
alter table public.applicants add column organization_id uuid;
alter table public.applicant_events add column organization_id uuid;
alter table public.applicant_notes add column organization_id uuid;
alter table public.applicant_fit_analyses add column organization_id uuid;
alter table public.board_requirement_sets add column organization_id uuid;
alter table public.hiring_monthly add column organization_id uuid;
alter table public.hire_history add column organization_id uuid;

do $$
declare
  v_default_org uuid := '00000000-0000-4000-8000-000000000001';
begin
  insert into public.organizations (id, name)
  values (v_default_org, 'TeamBuilder')
  on conflict (id) do nothing;

  insert into public.organization_members (organization_id, user_id, role)
  select v_default_org, users.id, 'owner'
  from auth.users as users
  on conflict (organization_id, user_id) do nothing;

  update public.boards
  set organization_id = v_default_org
  where organization_id is null;

  update public.board_columns as column_row
  set organization_id = board.organization_id
  from public.boards as board
  where column_row.board_id = board.id
    and column_row.organization_id is null;

  update public.applicants as applicant
  set organization_id = board.organization_id
  from public.boards as board
  where applicant.board_id = board.id
    and applicant.organization_id is null;

  update public.applicant_events as event
  set organization_id = board.organization_id
  from public.boards as board
  where event.board_id = board.id
    and event.organization_id is null;

  update public.applicant_notes as note
  set organization_id = board.organization_id
  from public.boards as board
  where note.board_id = board.id
    and note.organization_id is null;

  update public.applicant_fit_analyses as analysis
  set organization_id = board.organization_id
  from public.boards as board
  where analysis.board_id = board.id
    and analysis.organization_id is null;

  update public.board_requirement_sets as requirement_set
  set organization_id = board.organization_id
  from public.boards as board
  where requirement_set.board_id = board.id
    and requirement_set.organization_id is null;

  update public.hiring_monthly
  set organization_id = v_default_org
  where organization_id is null;

  update public.hire_history
  set organization_id = v_default_org
  where organization_id is null;
end;
$$;

alter table public.boards alter column organization_id set not null;
alter table public.board_columns alter column organization_id set not null;
alter table public.applicants alter column organization_id set not null;
alter table public.applicant_events alter column organization_id set not null;
alter table public.applicant_notes alter column organization_id set not null;
alter table public.applicant_fit_analyses alter column organization_id set not null;
alter table public.board_requirement_sets alter column organization_id set not null;
alter table public.hiring_monthly alter column organization_id set not null;
alter table public.hire_history alter column organization_id set not null;

alter table public.boards
  add constraint boards_organization_id_id_unique unique (organization_id, id);

drop index if exists public.boards_department_name_lower_key;
create unique index boards_organization_department_name_lower_key
  on public.boards (organization_id, department, lower(name));

alter table public.board_columns
  add constraint board_columns_organization_board_fk
  foreign key (organization_id, board_id)
  references public.boards (organization_id, id) on delete cascade;

alter table public.applicants
  add constraint applicants_organization_board_fk
  foreign key (organization_id, board_id)
  references public.boards (organization_id, id) on delete cascade;

alter table public.applicant_events
  add constraint applicant_events_organization_board_fk
  foreign key (organization_id, board_id)
  references public.boards (organization_id, id) on delete cascade;

alter table public.applicant_notes
  add constraint applicant_notes_organization_board_fk
  foreign key (organization_id, board_id)
  references public.boards (organization_id, id) on delete cascade;

alter table public.applicant_fit_analyses
  add constraint applicant_fit_analyses_organization_board_fk
  foreign key (organization_id, board_id)
  references public.boards (organization_id, id) on delete cascade;

alter table public.board_requirement_sets
  add constraint board_requirement_sets_organization_board_fk
  foreign key (organization_id, board_id)
  references public.boards (organization_id, id) on delete cascade;

alter table public.hiring_monthly
  add constraint hiring_monthly_organization_fk
  foreign key (organization_id)
  references public.organizations (id) on delete cascade;

alter table public.hiring_monthly drop constraint if exists hiring_monthly_pkey;
alter table public.hiring_monthly
  add constraint hiring_monthly_pkey primary key (organization_id, month, department);

alter table public.hire_history
  add constraint hire_history_organization_fk
  foreign key (organization_id)
  references public.organizations (id) on delete cascade;

create index hire_history_organization_hired_on_idx
  on public.hire_history (organization_id, hired_on);

create or replace function public.prevent_organization_change()
returns trigger
language plpgsql
as $$
begin
  if new.organization_id is distinct from old.organization_id then
    raise exception 'The organization cannot be changed';
  end if;

  return new;
end;
$$;

create trigger boards_prevent_organization_change
  before update on public.boards
  for each row execute function public.prevent_organization_change();

create trigger board_columns_prevent_organization_change
  before update on public.board_columns
  for each row execute function public.prevent_organization_change();

create trigger applicants_prevent_organization_change
  before update on public.applicants
  for each row execute function public.prevent_organization_change();

create trigger applicant_events_prevent_organization_change
  before update on public.applicant_events
  for each row execute function public.prevent_organization_change();

create trigger applicant_notes_prevent_organization_change
  before update on public.applicant_notes
  for each row execute function public.prevent_organization_change();

create trigger applicant_fit_analyses_prevent_organization_change
  before update on public.applicant_fit_analyses
  for each row execute function public.prevent_organization_change();

create trigger board_requirement_sets_prevent_organization_change
  before update on public.board_requirement_sets
  for each row execute function public.prevent_organization_change();

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;

drop policy if exists "Authenticated users can read boards" on public.boards;
drop policy if exists "Authenticated users can insert boards" on public.boards;
drop policy if exists "Authenticated users can update boards" on public.boards;
drop policy if exists "Authenticated users can delete boards" on public.boards;

create policy "Organization members can read boards"
  on public.boards for select to authenticated
  using (public.is_org_member(organization_id));

create policy "Organization members can insert boards"
  on public.boards for insert to authenticated
  with check (public.is_org_member(organization_id));

create policy "Organization members can update boards"
  on public.boards for update to authenticated
  using (public.is_org_member(organization_id))
  with check (public.is_org_member(organization_id));

create policy "Organization members can delete boards"
  on public.boards for delete to authenticated
  using (public.is_org_member(organization_id));

drop policy if exists "Authenticated users can read board columns" on public.board_columns;
drop policy if exists "Authenticated users can insert board columns" on public.board_columns;
drop policy if exists "Authenticated users can update board columns" on public.board_columns;
drop policy if exists "Authenticated users can delete board columns" on public.board_columns;

create policy "Organization members can read board columns"
  on public.board_columns for select to authenticated
  using (public.is_org_member(organization_id));

create policy "Organization members can insert board columns"
  on public.board_columns for insert to authenticated
  with check (public.is_org_member(organization_id));

create policy "Organization members can update board columns"
  on public.board_columns for update to authenticated
  using (public.is_org_member(organization_id))
  with check (public.is_org_member(organization_id));

create policy "Organization members can delete board columns"
  on public.board_columns for delete to authenticated
  using (public.is_org_member(organization_id));

drop policy if exists "Authenticated users can read applicants" on public.applicants;
drop policy if exists "Authenticated users can insert applicants" on public.applicants;
drop policy if exists "Authenticated users can update applicants" on public.applicants;
drop policy if exists "Authenticated users can delete applicants" on public.applicants;

create policy "Organization members can read applicants"
  on public.applicants for select to authenticated
  using (public.is_org_member(organization_id));

create policy "Organization members can insert applicants"
  on public.applicants for insert to authenticated
  with check (public.is_org_member(organization_id));

create policy "Organization members can update applicants"
  on public.applicants for update to authenticated
  using (public.is_org_member(organization_id))
  with check (public.is_org_member(organization_id));

create policy "Organization members can delete applicants"
  on public.applicants for delete to authenticated
  using (public.is_org_member(organization_id));

drop policy if exists "Authenticated users can read applicant events" on public.applicant_events;
drop policy if exists "Authenticated users can insert applicant events" on public.applicant_events;

create policy "Organization members can read applicant events"
  on public.applicant_events for select to authenticated
  using (public.is_org_member(organization_id));

drop policy if exists "Authenticated users can read applicant notes" on public.applicant_notes;
drop policy if exists "Authenticated users can insert applicant notes" on public.applicant_notes;

create policy "Organization members can read applicant notes"
  on public.applicant_notes for select to authenticated
  using (public.is_org_member(organization_id));

create policy "Organization members can insert applicant notes"
  on public.applicant_notes for insert to authenticated
  with check (public.is_org_member(organization_id) and author_id = auth.uid());

drop policy if exists "Authenticated users can read applicant fit analyses" on public.applicant_fit_analyses;

create policy "Organization members can read applicant fit analyses"
  on public.applicant_fit_analyses for select to authenticated
  using (public.is_org_member(organization_id));

drop policy if exists "Authenticated users can read board requirement sets" on public.board_requirement_sets;

create policy "Organization members can read board requirement sets"
  on public.board_requirement_sets for select to authenticated
  using (public.is_org_member(organization_id));

drop policy if exists "Authenticated users can read hiring monthly" on public.hiring_monthly;
drop policy if exists "Authenticated users can read hire history" on public.hire_history;

create policy "Organization members can read hiring monthly"
  on public.hiring_monthly for select to authenticated
  using (public.is_org_member(organization_id));

create policy "Organization members can read hire history"
  on public.hire_history for select to authenticated
  using (public.is_org_member(organization_id));

create policy "Organization members can read organizations"
  on public.organizations for select to authenticated
  using (public.is_org_member(id));

create policy "Users can read their own organization memberships"
  on public.organization_members for select to authenticated
  using (user_id = auth.uid());

revoke all on table public.organizations from anon, authenticated;
revoke all on table public.organization_members from anon, authenticated;

grant select on table public.organizations to authenticated;
grant select on table public.organization_members to authenticated;

grant select, insert, update, delete on table public.organizations to service_role;
grant select, insert, update, delete on table public.organization_members to service_role;

revoke execute on function public.is_org_member(uuid) from public, anon;
revoke execute on function public.is_org_admin(uuid) from public, anon;
grant execute on function public.is_org_member(uuid) to authenticated, service_role;
grant execute on function public.is_org_admin(uuid) to authenticated, service_role;

revoke execute on function public.prevent_organization_change() from public, anon, authenticated;

create or replace function public.can_access_cv_object(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.applicants as applicant
    join public.boards as board on board.id = applicant.board_id
    join public.organization_members as member
      on member.organization_id = board.organization_id
    where split_part(p_name, '/', 1) = applicant.id::text
      and member.user_id = auth.uid()
  );
$$;

create or replace function public.can_access_job_spec_object(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.boards as board
    join public.organization_members as member
      on member.organization_id = board.organization_id
    where split_part(p_name, '/', 1) = board.id::text
      and member.user_id = auth.uid()
  );
$$;

revoke execute on function public.can_access_cv_object(text) from public, anon;
revoke execute on function public.can_access_job_spec_object(text) from public, anon;
grant execute on function public.can_access_cv_object(text) to authenticated;
grant execute on function public.can_access_job_spec_object(text) to authenticated;

drop policy if exists "Applicant CVs are readable by authenticated users" on storage.objects;
drop policy if exists "Applicant CVs can be uploaded by authenticated users" on storage.objects;
drop policy if exists "Applicant CVs can be updated by authenticated users" on storage.objects;
drop policy if exists "Applicant CVs can be deleted by authenticated users" on storage.objects;
drop policy if exists "Job specs are readable by authenticated users" on storage.objects;
drop policy if exists "Job specs can be uploaded by authenticated users" on storage.objects;
drop policy if exists "Job specs can be updated by authenticated users" on storage.objects;
drop policy if exists "Job specs can be deleted by authenticated users" on storage.objects;

create policy "Organization members can read applicant CVs"
  on storage.objects for select to authenticated
  using (bucket_id = 'cvs' and public.can_access_cv_object(name));

create policy "Organization members can upload applicant CVs"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'cvs' and public.can_access_cv_object(name));

create policy "Organization members can update applicant CVs"
  on storage.objects for update to authenticated
  using (bucket_id = 'cvs' and public.can_access_cv_object(name))
  with check (bucket_id = 'cvs' and public.can_access_cv_object(name));

create policy "Organization members can delete applicant CVs"
  on storage.objects for delete to authenticated
  using (bucket_id = 'cvs' and public.can_access_cv_object(name));

create policy "Organization members can read job specs"
  on storage.objects for select to authenticated
  using (bucket_id = 'job-specs' and public.can_access_job_spec_object(name));

create policy "Organization members can upload job specs"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'job-specs' and public.can_access_job_spec_object(name));

create policy "Organization members can update job specs"
  on storage.objects for update to authenticated
  using (bucket_id = 'job-specs' and public.can_access_job_spec_object(name))
  with check (bucket_id = 'job-specs' and public.can_access_job_spec_object(name));

create policy "Organization members can delete job specs"
  on storage.objects for delete to authenticated
  using (bucket_id = 'job-specs' and public.can_access_job_spec_object(name));

drop function if exists public.create_board(text, text, date, integer);

create function public.create_board(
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
  if not public.is_org_member(p_organization_id) then
    raise exception 'Organization not found';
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

revoke execute on function public.create_board(uuid, text, text, date, integer)
  from public, anon;
grant execute on function public.create_board(uuid, text, text, date, integer)
  to authenticated;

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

create or replace function public.record_applicant_edit_event(p_applicant_id uuid)
returns void
language plpgsql
security definer
set search_path = public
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
    or not public.is_org_member(v_organization_id) then
    raise exception 'Applicant not found';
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

revoke execute on function public.record_applicant_edit_event(uuid) from public, anon;
grant execute on function public.record_applicant_edit_event(uuid) to authenticated;

create or replace function public.log_applicant_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_name text;
  v_step_name text;
  v_action text;
begin
  v_actor_name := coalesce(
    nullif(trim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
    nullif(trim(auth.jwt() ->> 'email'), ''),
    'A teammate'
  );

  if tg_op = 'INSERT' then
    insert into public.applicant_events (
      organization_id,
      board_id,
      applicant_id,
      actor_name,
      action,
      message
    )
    values (
      new.organization_id,
      new.board_id,
      new.id,
      v_actor_name,
      'created',
      v_actor_name || ' has added ' || new.full_name || ' as an applicant'
    );

    return new;
  end if;

  if new.column_id is distinct from old.column_id then
    select name into v_step_name
    from public.board_columns
    where id = new.column_id
      and board_id = new.board_id;

    if v_step_name is not null then
      insert into public.applicant_events (
        organization_id,
        board_id,
        applicant_id,
        actor_name,
        action,
        message
      )
      values (
        new.organization_id,
        new.board_id,
        new.id,
        v_actor_name,
        'moved',
        v_actor_name || ' has moved ' || new.full_name || ' to ' || v_step_name || ' step'
      );
    end if;
  end if;

  if new.status is distinct from old.status then
    v_action := case new.status
      when 'hired' then 'hired'
      when 'rejected' then 'rejected'
      when 'active' then 'reopened'
      else null
    end;

    if v_action is not null then
      insert into public.applicant_events (
        organization_id,
        board_id,
        applicant_id,
        actor_name,
        action,
        message
      )
      values (
        new.organization_id,
        new.board_id,
        new.id,
        v_actor_name,
        v_action,
        v_actor_name || ' has ' || v_action || ' ' || new.full_name
      );
    end if;
  end if;

  return new;
end;
$$;

revoke execute on function public.log_applicant_event() from public, anon, authenticated;

drop function if exists public.bump_hiring_month(date, text, integer, integer, integer);

create function public.bump_hiring_month(
  p_organization_id uuid,
  p_month date,
  p_department text,
  p_in integer,
  p_hired integer,
  p_rejected integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  insert into public.hiring_monthly (
    organization_id,
    month,
    department,
    applicants_in,
    hired,
    rejected
  )
  values (
    p_organization_id,
    v_month,
    p_department,
    greatest(p_in, 0),
    greatest(p_hired, 0),
    greatest(p_rejected, 0)
  )
  on conflict (organization_id, month, department) do update
  set applicants_in = greatest(public.hiring_monthly.applicants_in + p_in, 0),
      hired = greatest(public.hiring_monthly.hired + p_hired, 0),
      rejected = greatest(public.hiring_monthly.rejected + p_rejected, 0);
end;
$$;

revoke execute on function public.bump_hiring_month(uuid, date, text, integer, integer, integer)
  from public, anon, authenticated;

create or replace function public.record_hiring_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_organization_id uuid;
  v_department text;
  v_board_created date;
  v_hired_on date;
  v_hired_department text;
  v_hired_organization_id uuid;
  v_rejected_month date;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  select department, organization_id, (created_at at time zone 'utc')::date
  into v_department, v_organization_id, v_board_created
  from public.boards
  where id = new.board_id;

  if v_department is null or v_organization_id is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    perform public.bump_hiring_month(
      v_organization_id,
      (new.applied_at at time zone 'utc')::date,
      v_department,
      1,
      0,
      0
    );
    return new;
  end if;

  if old.status = 'hired' then
    delete from public.hire_history
    where applicant_id = new.id
    returning hired_on, department, organization_id
    into v_hired_on, v_hired_department, v_hired_organization_id;

    if v_hired_on is not null then
      perform public.bump_hiring_month(
        v_hired_organization_id,
        v_hired_on,
        v_hired_department,
        0,
        -1,
        0
      );
    end if;
  elsif old.status = 'rejected' then
    select (created_at at time zone 'utc')::date
    into v_rejected_month
    from public.applicant_events
    where board_id = new.board_id
      and applicant_id = new.id
      and action = 'rejected'
    order by created_at desc
    limit 1;

    perform public.bump_hiring_month(
      v_organization_id,
      coalesce(v_rejected_month, v_today),
      v_department,
      0,
      0,
      -1
    );
  end if;

  if new.status = 'hired' then
    perform public.bump_hiring_month(
      v_organization_id,
      v_today,
      v_department,
      0,
      1,
      0
    );

    insert into public.hire_history (
      organization_id,
      applicant_id,
      department,
      hired_on,
      days_to_hire
    )
    values (
      v_organization_id,
      new.id,
      v_department,
      v_today,
      greatest(0, least(32767, v_today - v_board_created))
    )
    on conflict (applicant_id) do update
    set organization_id = excluded.organization_id,
        department = excluded.department,
        hired_on = excluded.hired_on,
        days_to_hire = excluded.days_to_hire;
  elsif new.status = 'rejected' then
    perform public.bump_hiring_month(
      v_organization_id,
      v_today,
      v_department,
      0,
      0,
      1
    );
  end if;

  return new;
end;
$$;

revoke execute on function public.record_hiring_history() from public, anon, authenticated;
