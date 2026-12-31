-- Phase 2 of docs/MULTI_TENANCY_PLAN.md: organization lifecycle.
-- Clients never write organizations, memberships, invitations, or transfers directly. Everything
-- goes through the security definer functions below, which re-check the caller, the role, the
-- MFA state, and rate limits themselves. Supporting tables live in the `private` schema.

create extension if not exists unaccent with schema extensions;

-- 1. Supporting tables (private schema, row level security on, no client grants).
create table private.creation_grants (
  email text primary key,
  remaining integer not null check (remaining >= 0),
  note text not null default '',
  granted_at timestamptz not null default now(),
  constraint creation_grants_email_check
    check (email = lower(btrim(email)) and position('@' in email) > 1)
);

create table private.invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  email text not null,
  role text not null,
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  status text not null default 'pending',
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  constraint invitations_role_check check (role in ('admin', 'member')),
  constraint invitations_status_check
    check (status in ('pending', 'accepted', 'declined', 'revoked')),
  constraint invitations_email_check
    check (email = lower(btrim(email)) and char_length(email) <= 254)
);

create unique index invitations_one_pending_idx
  on private.invitations (organization_id, email) where status = 'pending';
create index invitations_pending_email_idx
  on private.invitations (email) where status = 'pending';

create table private.ownership_transfers (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  constraint ownership_transfers_distinct_check check (from_user <> to_user)
);

create table private.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (key, window_start)
);

create table private.reserved_names (
  name_key text primary key
);

insert into private.reserved_names (name_key)
values
  ('teambuilder'), ('team builder'), ('supabase'), ('admin'), ('administrator'), ('support'),
  ('security'), ('root'), ('system'), ('official'), ('staff'), ('postmaster'), ('noreply'),
  ('no reply'), ('teambuilder support'), ('teambuilder admin');

-- Outbox for e-mails that must not depend on the client calling a function. Phase 3 drains it.
create table private.notifications (
  id bigint generated always as identity primary key,
  kind text not null,
  organization_id uuid not null,
  actor_id uuid,
  target_user_id uuid,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  constraint notifications_kind_check check (kind ~ '^[a-z_]{3,50}$')
);

alter table private.creation_grants enable row level security;
alter table private.invitations enable row level security;
alter table private.ownership_transfers enable row level security;
alter table private.rate_limits enable row level security;
alter table private.reserved_names enable row level security;
alter table private.notifications enable row level security;

revoke all on table
  private.creation_grants,
  private.invitations,
  private.ownership_transfers,
  private.rate_limits,
  private.reserved_names,
  private.notifications
  from public, anon, authenticated, service_role;

-- 2. MFA and step-up. `mfa_enforced()` is the single switch Phase 4 flips to true.
create function private.mfa_enforced()
returns boolean
language sql
stable
set search_path = ''
as $$
  select false;
$$;

comment on function private.mfa_enforced() is
  'Phase 4 returns true. Until then no session needs MFA and step-up checks always pass.';

create or replace function private.mfa_ok()
returns boolean
language sql
stable
set search_path = ''
as $$
  select not private.mfa_enforced() or coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

create function private.recent_mfa(p_seconds integer)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(auth.jwt() -> 'amr') = 'array'
          then auth.jwt() -> 'amr'
          else '[]'::jsonb
        end
      ) as entry
      where entry ->> 'method' in ('totp', 'webauthn', 'phone')
        and (entry ->> 'timestamp') ~ '^[0-9]{1,12}$'
        and (entry ->> 'timestamp')::bigint >= extract(epoch from now())::bigint - p_seconds
    ),
    false
  );
$$;

create function private.require_step_up()
returns void
language plpgsql
set search_path = ''
as $$
begin
  if private.mfa_enforced() and not private.recent_mfa(300) then
    raise exception 'Recent authenticator confirmation is required'
      using errcode = '42501', hint = 'step_up_required';
  end if;
end;
$$;

-- 3. Small helpers used by the RPCs.
create function private.current_uid()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication is required' using errcode = '28000';
  end if;

  return v_uid;
end;
$$;

create function private.confirmed_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(u.email)
  from auth.users as u
  where u.id = auth.uid() and u.email_confirmed_at is not null;
$$;

create function private.rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz :=
    to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  insert into private.rate_limits as r (key, window_start, hits)
  values (p_key, v_start, 1)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;

  if v_hits > p_limit then
    raise exception 'Too many requests. Try again later.' using errcode = 'PT429';
  end if;

  if v_hits = 1 then
    delete from private.rate_limits where window_start < now() - interval '2 days';
  end if;
end;
$$;

create function private.audit(p_organization_id uuid, p_action text, p_target uuid, p_detail jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.organization_audit_log
    (organization_id, actor_id, actor_role, action, target_user_id, detail)
  values
    (p_organization_id, auth.uid(), coalesce(private.org_role(p_organization_id), 'user'),
     p_action, p_target, coalesce(p_detail, '{}'::jsonb));
$$;

create function private.require_admin(p_organization_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_role text;
begin
  if not private.is_org_reader(p_organization_id) then
    raise exception 'Organization not found';
  end if;

  v_role := private.org_role(p_organization_id);

  if v_role is distinct from 'owner' and v_role is distinct from 'admin' then
    raise exception 'You do not have permission to change this organization'
      using errcode = '42501';
  end if;

  return v_role;
end;
$$;

create function private.require_owner(p_organization_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not private.is_org_reader(p_organization_id) then
    raise exception 'Organization not found';
  end if;

  if private.org_role(p_organization_id) is distinct from 'owner' then
    raise exception 'Only the owner can do this' using errcode = '42501';
  end if;
end;
$$;

create function private.name_key(p_name text)
returns text
language sql
stable
set search_path = ''
as $$
  select lower(
    extensions.unaccent('extensions.unaccent'::regdictionary, regexp_replace(btrim(p_name), '\s+', ' ', 'g'))
  );
$$;

create function private.check_org_name(p_name text)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_name is null
    or char_length(p_name) < 2
    or char_length(p_name) > 80
    or p_name <> btrim(p_name)
    or p_name ~ '[[:cntrl:]]' then
    raise exception 'The organization name must be 2 to 80 characters' using errcode = '22023';
  end if;

  if exists (select 1 from private.reserved_names as r where r.name_key = private.name_key(p_name)) then
    raise exception 'This organization name is not available' using errcode = '22023';
  end if;
end;
$$;

-- A person may not belong to two live organizations with the same normalized name. The check only
-- looks at the acting person's own memberships, so it never reveals other people's organizations.
create function private.assert_no_duplicate_name(p_name text, p_user_id uuid, p_exclude uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.organization_members as m
    join public.organizations as o on o.id = m.organization_id
    where m.user_id = p_user_id
      and o.deleted_at is null
      and (p_exclude is null or o.id <> p_exclude)
      and private.name_key(o.name) = private.name_key(p_name)
  ) then
    raise exception 'You already belong to an organization with this name' using errcode = '23505';
  end if;
end;
$$;

-- 4. Creating an organization (operator grants it per e-mail, see docs/MULTI_TENANCY_PLAN.md).
create function public.my_creation_allowance()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select g.remaining from private.creation_grants as g where g.email = private.confirmed_email()),
    0
  );
$$;

create function public.create_organization(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_id uuid;
begin
  perform private.require_step_up();
  perform private.rate_limit('create_org:' || v_uid, 5, 3600);

  update private.creation_grants
  set remaining = remaining - 1
  where email = private.confirmed_email() and remaining > 0;

  if not found then
    raise exception 'You are not allowed to create an organization' using errcode = '42501';
  end if;

  perform private.check_org_name(v_name);
  perform private.assert_no_duplicate_name(v_name, v_uid, null);

  insert into public.organizations (name, created_by) values (v_name, v_uid) returning id into v_id;
  insert into public.organization_members (organization_id, user_id, role) values (v_id, v_uid, 'owner');
  perform private.audit(v_id, 'organization_created', v_uid, '{}'::jsonb);

  return v_id;
end;
$$;

-- 5. Invitations. Acceptance is bound to the signed-in user's confirmed e-mail; there is no token.
create function public.create_invitation(p_organization_id uuid, p_email text, p_role text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
begin
  perform private.require_admin(p_organization_id);

  if p_role is null or p_role not in ('admin', 'member') then
    raise exception 'Invitations can only grant admin or member' using errcode = '22023';
  end if;

  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Enter a valid e-mail address' using errcode = '22023';
  end if;

  if p_role = 'admin' then
    perform private.require_step_up();
  end if;

  perform private.rate_limit('invite:' || v_uid, 30, 3600);
  perform private.rate_limit('invite_org:' || p_organization_id, 100, 86400);

  if exists (
    select 1
    from public.organization_members as m
    join auth.users as u on u.id = m.user_id
    where m.organization_id = p_organization_id and lower(u.email) = v_email
  ) then
    raise exception 'This person is already a member' using errcode = '23505';
  end if;

  insert into private.invitations as i (organization_id, email, role, invited_by)
  values (p_organization_id, v_email, p_role, v_uid)
  on conflict (organization_id, email) where status = 'pending'
  do update set role = excluded.role,
                invited_by = excluded.invited_by,
                created_at = now(),
                expires_at = now() + interval '7 days'
  returning i.id into v_id;

  perform private.audit(p_organization_id, 'invitation_created', null,
    jsonb_build_object('invitation_id', v_id, 'role', p_role, 'email', v_email));

  return v_id;
end;
$$;

create function public.list_invitations(p_organization_id uuid)
returns table (
  invitation_id uuid,
  invitation_email text,
  invitation_role text,
  invited_by_email text,
  created_at timestamptz,
  expires_at timestamptz,
  expired boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin(p_organization_id);

  return query
    select i.id, i.email, i.role, lower(u.email)::text, i.created_at, i.expires_at, i.expires_at <= now()
    from private.invitations as i
    left join auth.users as u on u.id = i.invited_by
    where i.organization_id = p_organization_id and i.status = 'pending'
    order by i.created_at desc;
end;
$$;

create function public.revoke_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_org uuid;
begin
  select i.organization_id into v_org
  from private.invitations as i
  where i.id = p_invitation_id and i.status = 'pending';

  if v_org is null then
    raise exception 'Invitation not found';
  end if;

  perform private.require_admin(v_org);

  update private.invitations
  set status = 'revoked', resolved_at = now(), resolved_by = v_uid
  where id = p_invitation_id;

  perform private.audit(v_org, 'invitation_revoked', null, jsonb_build_object('invitation_id', p_invitation_id));
end;
$$;

create function public.my_pending_invitations()
returns table (
  invitation_id uuid,
  organization_id uuid,
  organization_name text,
  organization_created_at timestamptz,
  invitation_role text,
  invited_by_email text,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  perform private.current_uid();
  v_email := private.confirmed_email();

  return query
    select i.id, o.id, o.name, o.created_at, i.role, lower(u.email)::text, i.expires_at
    from private.invitations as i
    join public.organizations as o on o.id = i.organization_id
    left join auth.users as u on u.id = i.invited_by
    where i.status = 'pending'
      and i.email = v_email
      and i.expires_at > now()
      and o.deleted_at is null
    order by i.created_at desc;
end;
$$;

create function public.accept_invitation(p_invitation_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_email text := private.confirmed_email();
  v_invitation private.invitations%rowtype;
  v_name text;
begin
  if not private.mfa_ok() then
    raise exception 'Recent authenticator confirmation is required'
      using errcode = '42501', hint = 'mfa_required';
  end if;

  perform private.rate_limit('accept:' || v_uid, 20, 3600);

  select i.* into v_invitation
  from private.invitations as i
  join public.organizations as o on o.id = i.organization_id
  where i.id = p_invitation_id
    and i.status = 'pending'
    and i.email = v_email
    and i.expires_at > now()
    and o.deleted_at is null
  for update of i;

  if not found then
    raise exception 'Invitation not found';
  end if;

  if exists (
    select 1 from public.organization_members as m
    where m.organization_id = v_invitation.organization_id and m.user_id = v_uid
  ) then
    raise exception 'You are already a member of this organization' using errcode = '23505';
  end if;

  select o.name into v_name from public.organizations as o where o.id = v_invitation.organization_id;
  perform private.assert_no_duplicate_name(v_name, v_uid, null);

  insert into public.organization_members (organization_id, user_id, role)
  values (v_invitation.organization_id, v_uid, v_invitation.role);

  update private.invitations
  set status = 'accepted', resolved_at = now(), resolved_by = v_uid
  where id = v_invitation.id;

  perform private.audit(v_invitation.organization_id, 'invitation_accepted', v_uid,
    jsonb_build_object('invitation_id', v_invitation.id, 'role', v_invitation.role));

  return v_invitation.organization_id;
end;
$$;

create function public.decline_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_org uuid;
begin
  select i.organization_id into v_org
  from private.invitations as i
  where i.id = p_invitation_id
    and i.status = 'pending'
    and i.email = private.confirmed_email();

  if v_org is null then
    raise exception 'Invitation not found';
  end if;

  update private.invitations
  set status = 'declined', resolved_at = now(), resolved_by = v_uid
  where id = p_invitation_id;

  perform private.audit(v_org, 'invitation_declined', v_uid, jsonb_build_object('invitation_id', p_invitation_id));
end;
$$;

-- 6. Members. Everyone in the organization sees names and roles; admins and owners also see e-mails.
create function public.list_members(p_organization_id uuid)
returns table (
  member_user_id uuid,
  member_name text,
  member_email text,
  member_role text,
  joined_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_is_admin boolean;
begin
  if not private.is_org_reader(p_organization_id) then
    raise exception 'Organization not found';
  end if;

  v_is_admin := private.is_org_admin(p_organization_id);

  return query
    select m.user_id,
           nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
           case when v_is_admin then lower(u.email)::text else null end,
           m.role,
           m.created_at
    from public.organization_members as m
    join auth.users as u on u.id = m.user_id
    where m.organization_id = p_organization_id
    order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, m.created_at;
end;
$$;

create function public.change_member_role(p_organization_id uuid, p_user_id uuid, p_role text)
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

  if p_role = 'admin' then
    insert into private.notifications (kind, organization_id, actor_id, target_user_id)
    values ('admin_granted', p_organization_id, v_uid, p_user_id);
  end if;
end;
$$;

create function public.remove_member(p_organization_id uuid, p_user_id uuid)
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

  if p_user_id = v_uid then
    raise exception 'Use leave to remove yourself' using errcode = '42501';
  end if;

  select m.role into v_target
  from public.organization_members as m
  where m.organization_id = p_organization_id and m.user_id = p_user_id;

  if v_target is null then
    raise exception 'Member not found';
  end if;

  if v_target = 'owner' then
    raise exception 'The owner cannot be removed' using errcode = '42501';
  end if;

  if v_target = 'admin' then
    perform private.require_step_up();
  end if;

  perform private.rate_limit('member_change:' || v_uid, 60, 3600);

  delete from public.organization_members
  where organization_id = p_organization_id and user_id = p_user_id;
end;
$$;

create function public.leave_organization(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_role text;
begin
  if not private.is_org_reader(p_organization_id) then
    raise exception 'Organization not found';
  end if;

  v_role := private.org_role(p_organization_id);

  if v_role = 'owner' then
    raise exception 'The owner cannot leave. Transfer ownership or delete the organization.'
      using errcode = '42501';
  end if;

  delete from public.organization_members
  where organization_id = p_organization_id and user_id = v_uid;
end;
$$;

-- 7. Organization details (owner only).
create function public.rename_organization(p_organization_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_old text;
begin
  perform private.require_owner(p_organization_id);
  perform private.require_step_up();
  perform private.rate_limit('rename:' || v_uid, 20, 3600);

  select o.name into v_old from public.organizations as o where o.id = p_organization_id;

  if v_old = v_name then
    return;
  end if;

  perform private.check_org_name(v_name);
  perform private.assert_no_duplicate_name(v_name, v_uid, p_organization_id);

  update public.organizations set name = v_name where id = p_organization_id;

  perform private.audit(p_organization_id, 'organization_renamed', null,
    jsonb_build_object('from', v_old, 'to', v_name));
end;
$$;

-- 8. Ownership transfer. The target must be an admin and must accept; the old owner becomes admin.
create function public.request_ownership_transfer(p_organization_id uuid, p_to_user uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_expires timestamptz;
begin
  perform private.require_owner(p_organization_id);
  perform private.require_step_up();
  perform private.rate_limit('transfer:' || v_uid, 10, 3600);

  if not exists (
    select 1 from public.organization_members as m
    where m.organization_id = p_organization_id and m.user_id = p_to_user and m.role = 'admin'
  ) then
    raise exception 'Ownership can only be transferred to an admin of this organization'
      using errcode = '22023';
  end if;

  if private.mfa_enforced() and not exists (
    select 1 from auth.mfa_factors as f
    where f.user_id = p_to_user and f.status = 'verified'
  ) then
    raise exception 'The new owner must set up an authenticator first' using errcode = '22023';
  end if;

  delete from private.ownership_transfers where organization_id = p_organization_id;

  insert into private.ownership_transfers (organization_id, from_user, to_user)
  values (p_organization_id, v_uid, p_to_user)
  returning expires_at into v_expires;

  insert into private.notifications (kind, organization_id, actor_id, target_user_id)
  values ('ownership_transfer_requested', p_organization_id, v_uid, p_to_user);

  perform private.audit(p_organization_id, 'ownership_transfer_requested', p_to_user, '{}'::jsonb);

  return v_expires;
end;
$$;

create function public.my_pending_ownership_transfers()
returns table (
  transfer_organization_id uuid,
  organization_name text,
  from_email text,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.current_uid();

  return query
    select t.organization_id, o.name, lower(u.email)::text, t.expires_at
    from private.ownership_transfers as t
    join public.organizations as o on o.id = t.organization_id
    join auth.users as u on u.id = t.from_user
    where t.to_user = auth.uid()
      and t.expires_at > now()
      and o.deleted_at is null
      and exists (
        select 1 from public.organization_members as m
        where m.organization_id = t.organization_id and m.user_id = t.to_user and m.role = 'admin'
      );
end;
$$;

create function public.accept_ownership_transfer(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_transfer private.ownership_transfers%rowtype;
  v_rows integer;
begin
  if not private.mfa_ok() then
    raise exception 'Recent authenticator confirmation is required'
      using errcode = '42501', hint = 'mfa_required';
  end if;

  perform private.require_step_up();
  perform private.rate_limit('transfer:' || v_uid, 10, 3600);

  select t.* into v_transfer
  from private.ownership_transfers as t
  join public.organizations as o on o.id = t.organization_id
  where t.organization_id = p_organization_id
    and t.to_user = v_uid
    and t.expires_at > now()
    and o.deleted_at is null
  for update of t;

  if not found then
    raise exception 'Ownership transfer not found';
  end if;

  perform set_config('teambuilder.allow_owner_change', 'on', true);

  update public.organization_members
  set role = 'admin'
  where organization_id = p_organization_id and user_id = v_transfer.from_user and role = 'owner';

  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception 'Ownership transfer is no longer valid' using errcode = '22023';
  end if;

  update public.organization_members
  set role = 'owner'
  where organization_id = p_organization_id and user_id = v_uid and role = 'admin';

  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception 'Ownership transfer is no longer valid' using errcode = '22023';
  end if;

  perform set_config('teambuilder.allow_owner_change', '', true);

  delete from private.ownership_transfers where organization_id = p_organization_id;

  insert into private.notifications (kind, organization_id, actor_id, target_user_id)
  values ('ownership_transferred', p_organization_id, v_uid, v_transfer.from_user);

  perform private.audit(p_organization_id, 'ownership_transferred', v_transfer.from_user, '{}'::jsonb);
end;
$$;

create function public.cancel_ownership_transfer(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_transfer private.ownership_transfers%rowtype;
begin
  select t.* into v_transfer
  from private.ownership_transfers as t
  where t.organization_id = p_organization_id and (t.from_user = v_uid or t.to_user = v_uid);

  if not found then
    raise exception 'Ownership transfer not found';
  end if;

  delete from private.ownership_transfers where organization_id = p_organization_id;

  perform private.audit(
    p_organization_id,
    case when v_transfer.from_user = v_uid then 'ownership_transfer_cancelled' else 'ownership_transfer_declined' end,
    case when v_transfer.from_user = v_uid then v_transfer.to_user else v_transfer.from_user end,
    '{}'::jsonb
  );
end;
$$;

-- 9. Deleting an organization: soft delete with a 7 day grace period, then a service-role purge.
create function public.delete_organization(p_organization_id uuid, p_confirm_name text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_name text;
  v_purge_after timestamptz := now() + interval '7 days';
begin
  perform private.require_owner(p_organization_id);
  perform private.require_step_up();
  perform private.rate_limit('delete_org:' || v_uid, 5, 3600);

  select o.name into v_name from public.organizations as o where o.id = p_organization_id;

  if private.name_key(coalesce(p_confirm_name, '')) <> private.name_key(v_name) then
    raise exception 'Type the exact organization name to confirm' using errcode = '22023';
  end if;

  update private.invitations
  set status = 'revoked', resolved_at = now(), resolved_by = v_uid
  where organization_id = p_organization_id and status = 'pending';

  delete from private.ownership_transfers where organization_id = p_organization_id;

  perform private.audit(p_organization_id, 'organization_deleted', null,
    jsonb_build_object('purge_after', v_purge_after));

  update public.organizations
  set deleted_at = now(), deleted_by = v_uid, purge_after = v_purge_after
  where id = p_organization_id;

  insert into private.notifications (kind, organization_id, actor_id, target_user_id)
  values ('organization_deletion_scheduled', p_organization_id, v_uid, v_uid);

  return v_purge_after;
end;
$$;

create function public.my_deleted_organizations()
returns table (
  deleted_organization_id uuid,
  organization_name text,
  deleted_at timestamptz,
  purge_after timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.current_uid();

  return query
    select o.id, o.name, o.deleted_at, o.purge_after
    from public.organizations as o
    join public.organization_members as m on m.organization_id = o.id
    where m.user_id = auth.uid()
      and m.role = 'owner'
      and o.deleted_at is not null
      and o.purge_after > now();
end;
$$;

create function public.restore_organization(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
begin
  if not private.mfa_ok() then
    raise exception 'Recent authenticator confirmation is required'
      using errcode = '42501', hint = 'mfa_required';
  end if;

  if not exists (
    select 1
    from public.organizations as o
    join public.organization_members as m on m.organization_id = o.id
    where o.id = p_organization_id
      and m.user_id = v_uid
      and m.role = 'owner'
      and o.deleted_at is not null
      and o.purge_after > now()
  ) then
    raise exception 'Organization not found';
  end if;

  perform private.require_step_up();

  update public.organizations
  set deleted_at = null, deleted_by = null, purge_after = null
  where id = p_organization_id;

  perform private.audit(p_organization_id, 'organization_restored', null, '{}'::jsonb);
end;
$$;

-- 10. Export audit. The export itself runs in the browser from data the member can already read;
-- this call only records that it happened (docs/MULTI_TENANCY_PLAN.md decision R4).
create function public.record_export(p_organization_id uuid, p_row_count integer default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
begin
  perform private.require_admin(p_organization_id);
  perform private.rate_limit('export:' || v_uid, 30, 3600);

  perform private.audit(p_organization_id, 'export_created', null,
    jsonb_build_object('rows', greatest(0, least(coalesce(p_row_count, 0), 1000000))));
end;
$$;

create function public.list_audit_log(p_organization_id uuid, p_limit integer default 100, p_before bigint default null)
returns table (
  entry_id bigint,
  entry_created_at timestamptz,
  entry_action text,
  entry_actor_email text,
  entry_actor_role text,
  entry_target_email text,
  entry_detail jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin(p_organization_id);

  return query
    select l.id, l.created_at, l.action, lower(actor.email)::text, l.actor_role, lower(target.email)::text, l.detail
    from public.organization_audit_log as l
    left join auth.users as actor on actor.id = l.actor_id
    left join auth.users as target on target.id = l.target_user_id
    where l.organization_id = p_organization_id
      and (p_before is null or l.id < p_before)
    order by l.id desc
    limit greatest(1, least(coalesce(p_limit, 100), 200));
end;
$$;

-- 11. Purge. Service role only. The Edge Function deletes the storage objects first (it can list
-- them with organization_storage_paths), then calls purge_organization, whose cascade removes every
-- tenant row including hiring history. The audit log keeps a tombstone.
create function public.organizations_due_for_purge()
returns table (due_organization_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id
  from public.organizations as o
  where o.deleted_at is not null and o.purge_after <= now()
  order by o.purge_after
  limit 50;
$$;

create function public.organization_storage_paths(p_organization_id uuid)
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
    select 'cvs'::text, a.cv_path
    from public.applicants as a
    where a.organization_id = p_organization_id and a.cv_path is not null
    union all
    select 'job-specs'::text, b.job_spec_path
    from public.boards as b
    where b.organization_id = p_organization_id and b.job_spec_path is not null;
end;
$$;

create function public.purge_organization(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org public.organizations%rowtype;
begin
  select o.* into v_org
  from public.organizations as o
  where o.id = p_organization_id and o.deleted_at is not null and o.purge_after <= now()
  for update;

  if not found then
    raise exception 'Organization is not due for purge';
  end if;

  perform set_config('teambuilder.allow_owner_change', 'on', true);

  insert into public.organization_audit_log (organization_id, actor_id, actor_role, action, detail)
  values (
    p_organization_id, null, 'service', 'organization_purged',
    jsonb_build_object('created_at', v_org.created_at, 'deleted_at', v_org.deleted_at)
  );

  delete from public.organizations where id = p_organization_id;

  perform set_config('teambuilder.allow_owner_change', '', true);
end;
$$;

-- 12. Grants. Nothing is executable by default; every function below is granted explicitly.
alter default privileges for role postgres revoke execute on functions from public;

do $$
declare
  r record;
begin
  for r in select p.oid::regprocedure as signature from pg_proc as p where p.pronamespace = 'private'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.signature);
  end loop;
end;
$$;

-- Used inside row level security policies, which run as the caller.
grant execute on function
  private.mfa_enforced(),
  private.mfa_ok(),
  private.org_role(uuid),
  private.is_org_reader(uuid),
  private.is_org_writer(uuid),
  private.is_org_admin(uuid),
  private.can_use_storage_object(text, text, text)
  to authenticated, service_role;

revoke all on function
  public.my_creation_allowance(),
  public.create_organization(text),
  public.create_invitation(uuid, text, text),
  public.list_invitations(uuid),
  public.revoke_invitation(uuid),
  public.my_pending_invitations(),
  public.accept_invitation(uuid),
  public.decline_invitation(uuid),
  public.list_members(uuid),
  public.change_member_role(uuid, uuid, text),
  public.remove_member(uuid, uuid),
  public.leave_organization(uuid),
  public.rename_organization(uuid, text),
  public.request_ownership_transfer(uuid, uuid),
  public.my_pending_ownership_transfers(),
  public.accept_ownership_transfer(uuid),
  public.cancel_ownership_transfer(uuid),
  public.delete_organization(uuid, text),
  public.my_deleted_organizations(),
  public.restore_organization(uuid),
  public.record_export(uuid, integer),
  public.list_audit_log(uuid, integer, bigint),
  public.organizations_due_for_purge(),
  public.organization_storage_paths(uuid),
  public.purge_organization(uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.my_creation_allowance(),
  public.create_organization(text),
  public.create_invitation(uuid, text, text),
  public.list_invitations(uuid),
  public.revoke_invitation(uuid),
  public.my_pending_invitations(),
  public.accept_invitation(uuid),
  public.decline_invitation(uuid),
  public.list_members(uuid),
  public.change_member_role(uuid, uuid, text),
  public.remove_member(uuid, uuid),
  public.leave_organization(uuid),
  public.rename_organization(uuid, text),
  public.request_ownership_transfer(uuid, uuid),
  public.my_pending_ownership_transfers(),
  public.accept_ownership_transfer(uuid),
  public.cancel_ownership_transfer(uuid),
  public.delete_organization(uuid, text),
  public.my_deleted_organizations(),
  public.restore_organization(uuid),
  public.record_export(uuid, integer),
  public.list_audit_log(uuid, integer, bigint)
  to authenticated;

grant execute on function
  public.organizations_due_for_purge(),
  public.organization_storage_paths(uuid),
  public.purge_organization(uuid)
  to service_role;
