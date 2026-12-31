-- Phase 3 of docs/MULTI_TENANCY_PLAN.md: what the Edge Functions need from the database.
--   * an e-mail outbox the maintenance function can claim and complete safely
--   * deletion reminders on days 3 and 6, an owner notification on every admin grant
--   * account state lookups and a fit-analysis quota (service role only)
--   * organization logos: a private bucket the clients can read but never write
-- Everything here is additive. Nothing the published website calls changes.

-- Future objects in `private` inherit no grants (Supabase grants everything to the API roles by default).
alter default privileges for role postgres in schema private
  revoke all on functions from anon, authenticated, service_role;
alter default privileges for role postgres in schema private
  revoke all on tables from anon, authenticated, service_role;

-- 1. Outbox bookkeeping.
alter table private.notifications
  add column attempts integer not null default 0,
  add column last_error text,
  add column sent_at timestamptz;

create index notifications_pending_idx on private.notifications (id) where sent_at is null;

create table private.deletion_reminders (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  day integer not null check (day in (3, 6)),
  created_at timestamptz not null default now(),
  primary key (organization_id, day)
);

alter table private.deletion_reminders enable row level security;
revoke all on table private.deletion_reminders from public, anon, authenticated, service_role;

create function public.claim_notifications(p_limit integer default 20)
returns table (
  notification_id bigint,
  notification_kind text,
  organization_name text,
  actor_email text,
  target_email text,
  owner_email text,
  organization_purge_after timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.notifications as old_rows where old_rows.sent_at < now() - interval '30 days';

  return query
  with picked as (
    select n.id
    from private.notifications as n
    where n.sent_at is null
      and n.attempts < 5
      and (n.claimed_at is null or n.claimed_at < now() - interval '10 minutes')
    order by n.id
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    for update skip locked
  ),
  claimed as (
    update private.notifications as n
    set claimed_at = now(), attempts = n.attempts + 1
    from picked
    where n.id = picked.id
    returning n.id, n.kind, n.organization_id, n.actor_id, n.target_user_id
  )
  select c.id, c.kind, o.name, lower(a.email)::text, lower(t.email)::text, lower(ow.email)::text, o.purge_after
  from claimed as c
  left join public.organizations as o on o.id = c.organization_id
  left join auth.users as a on a.id = c.actor_id
  left join auth.users as t on t.id = c.target_user_id
  left join lateral (
    select m.user_id
    from public.organization_members as m
    where m.organization_id = c.organization_id and m.role = 'owner'
    limit 1
  ) as own on true
  left join auth.users as ow on ow.id = own.user_id
  order by c.id;
end;
$$;

create function public.complete_notification(p_id bigint, p_ok boolean, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.notifications
  set sent_at = case when p_ok then now() end,
      last_error = case when p_ok then null else left(coalesce(p_error, 'unknown'), 300) end,
      claimed_at = case when p_ok then claimed_at end
  where id = p_id;
$$;

create function public.queue_deletion_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with due as (
    select o.id as organization_id, d.day
    from public.organizations as o
    cross join (values (3), (6)) as d (day)
    where o.deleted_at is not null
      and o.purge_after > now()
      and now() >= o.deleted_at + d.day * interval '1 day'
  ),
  inserted as (
    insert into private.deletion_reminders (organization_id, day)
    select due.organization_id, due.day from due
    on conflict do nothing
    returning organization_id, day
  )
  insert into private.notifications (kind, organization_id, actor_id, target_user_id)
  select 'organization_deletion_reminder', i.organization_id, null, m.user_id
  from inserted as i
  join public.organization_members as m on m.organization_id = i.organization_id and m.role = 'owner';

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 2. Every admin grant by a signed-in person tells the owner (decision D4 in the plan). Operators and
-- the ownership transfer are excluded: they have their own audit trail and notifications.
create function private.notify_admin_grant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
begin
  if new.role = 'admin'
    and (tg_op = 'INSERT' or old.role is distinct from 'admin')
    and auth.uid() is not null
    and coalesce(current_setting('teambuilder.allow_owner_change', true), '') <> 'on' then
    -- When someone accepts an admin invitation the grant was made by whoever invited them.
    select i.invited_by into v_actor
    from private.invitations as i
    join auth.users as u on lower(u.email) = i.email
    where tg_op = 'INSERT'
      and i.organization_id = new.organization_id
      and u.id = new.user_id
      and i.status = 'pending'
    limit 1;

    insert into private.notifications (kind, organization_id, actor_id, target_user_id)
    values ('admin_granted', new.organization_id, coalesce(v_actor, auth.uid()), new.user_id);
  end if;

  return new;
end;
$$;

create trigger organization_members_notify_admin
  after insert or update on public.organization_members
  for each row execute function private.notify_admin_grant();

create or replace function public.change_member_role(p_organization_id uuid, p_user_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_target text;
begin
  perform private.require_admin(p_organization_id);

  if p_role is null or p_role not in ('admin', 'member') then
    raise exception 'Choose admin or member' using errcode = '22023';
  end if;

  if p_user_id = v_uid then
    raise exception 'You cannot change your own role' using errcode = '42501';
  end if;

  select m.role into v_target
  from public.organization_members as m
  where m.organization_id = p_organization_id and m.user_id = p_user_id;

  if v_target is null then
    raise exception 'Member not found';
  end if;

  if v_target = 'owner' then
    raise exception 'The owner role changes only by transferring ownership' using errcode = '42501';
  end if;

  if v_target = p_role then
    return;
  end if;

  if p_role = 'admin' or v_target = 'admin' then
    perform private.require_step_up();
  end if;

  perform private.rate_limit('member_change:' || v_uid, 60, 3600);

  update public.organization_members
  set role = p_role
  where organization_id = p_organization_id and user_id = p_user_id;
end;
$$;

-- 3. Service role lookups used by the Edge Functions.
create function public.account_state(p_email text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select case when u.email_confirmed_at is null then 'unconfirmed' else 'confirmed' end
     from auth.users as u
     where lower(u.email) = lower(btrim(p_email))
     limit 1),
    'none'
  );
$$;

-- One analysis uses the shared Kilo quota, so it is limited per person and per organization.
create function public.consume_fit_quota(p_organization_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.rate_limit('fit_user:' || p_user_id, 60, 3600);
  perform private.rate_limit('fit_org:' || p_organization_id, 200, 86400);
end;
$$;

-- 4. Logos. The bucket is private and has no client write policy: only the organization-logo
-- Edge Function (service role) writes it, after sanitizing the SVG.
alter table public.organizations
  add column logo_path text,
  add constraint organizations_logo_path_check
    check (logo_path is null or logo_path = id::text || '/logo.svg');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('org-logos', 'org-logos', false, 102400, array['image/svg+xml'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_use_storage_object(p_bucket text, p_name text, p_mode text)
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
      when p_bucket = 'org-logos' then (
        select p_mode = 'read' and private.is_org_reader(o.id)
        from public.organizations as o
        where o.id::text = split_part(p_name, '/', 1)
      )
      else false
    end,
    false
  );
$$;

create policy "Organization readers can read logos"
  on storage.objects for select to authenticated
  using (bucket_id = 'org-logos' and private.can_use_storage_object(bucket_id, name, 'read'));

create function public.authorize_logo_change(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
begin
  perform private.require_owner(p_organization_id);
  perform private.require_step_up();
  perform private.rate_limit('logo:' || v_uid, 10, 3600);
end;
$$;

create function public.set_organization_logo(p_organization_id uuid, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.current_uid();
  perform private.require_owner(p_organization_id);
  perform private.require_step_up();

  if p_path is not null and p_path <> p_organization_id::text || '/logo.svg' then
    raise exception 'Invalid logo path' using errcode = '22023';
  end if;

  update public.organizations set logo_path = p_path where id = p_organization_id;

  perform private.audit(p_organization_id,
    case when p_path is null then 'organization_logo_removed' else 'organization_logo_changed' end,
    null, '{}'::jsonb);
end;
$$;

-- The purge removes every object an organization can own. Paths come from the row ids (the only
-- names the storage policies accept), not from the cv_path / job_spec_path columns, so an object
-- uploaded without its column being set is removed too. Missing objects are not an error.
create or replace function public.organization_storage_paths(p_organization_id uuid)
returns table (storage_bucket text, storage_path text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.organizations as o
    where o.id = p_organization_id and o.deleted_at is not null and o.purge_after <= now()
  ) then
    raise exception 'Organization is not due for purge';
  end if;

  return query
    select 'cvs'::text, a.id::text || '/cv.pdf'
    from public.applicants as a
    where a.organization_id = p_organization_id
    union all
    select 'job-specs'::text, b.id::text || '/job-spec.pdf'
    from public.boards as b
    where b.organization_id = p_organization_id
    union all
    select 'org-logos'::text, p_organization_id::text || '/logo.svg';
end;
$$;

-- 5. Grants.
revoke all on function private.notify_admin_grant() from public, anon, authenticated, service_role;

revoke all on function
  public.claim_notifications(integer),
  public.complete_notification(bigint, boolean, text),
  public.queue_deletion_reminders(),
  public.account_state(text),
  public.consume_fit_quota(uuid, uuid),
  public.authorize_logo_change(uuid),
  public.set_organization_logo(uuid, text),
  public.change_member_role(uuid, uuid, text),
  public.organization_storage_paths(uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.authorize_logo_change(uuid),
  public.set_organization_logo(uuid, text),
  public.change_member_role(uuid, uuid, text)
  to authenticated;

grant execute on function
  public.claim_notifications(integer),
  public.complete_notification(bigint, boolean, text),
  public.queue_deletion_reminders(),
  public.account_state(text),
  public.consume_fit_quota(uuid, uuid),
  public.organization_storage_paths(uuid)
  to service_role;
