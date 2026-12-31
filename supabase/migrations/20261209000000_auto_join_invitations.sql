-- A person who had no confirmed account when they were invited joins automatically: following the
-- e-mailed link, setting a password, and finishing any required second factor IS the consent, so a
-- review screen would only repeat it. Ignoring the e-mail still declines: the invitation simply
-- expires after 7 days.
--
-- A person who already has a confirmed account keeps the explicit accept (Invitations page), because
-- they have no link to click and nobody should be added to an organization they never agreed to.
-- Ownership transfers also still need an explicit accept.
--
-- This migration also removes the "new admin" e-mail to owners: a role change takes effect at once
-- and is recorded in the audit log, with no message sent.

-- 0. Remember, at invite time, whether the address already had a confirmed account.
alter table private.invitations add column auto_join boolean not null default false;

create or replace function public.create_invitation(p_organization_id uuid, p_email text, p_role text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
  v_auto boolean;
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

  v_auto := not exists (
    select 1 from auth.users as u
    where lower(u.email) = v_email and u.email_confirmed_at is not null
  );

  insert into private.invitations as i (organization_id, email, role, invited_by, auto_join)
  values (p_organization_id, v_email, p_role, v_uid, v_auto)
  on conflict (organization_id, email) where status = 'pending'
  do update set role = excluded.role,
                invited_by = excluded.invited_by,
                auto_join = excluded.auto_join,
                created_at = now(),
                expires_at = now() + interval '7 days'
  returning i.id into v_id;

  perform private.audit(p_organization_id, 'invitation_created', null,
    jsonb_build_object('invitation_id', v_id, 'role', p_role, 'email', v_email));

  return v_id;
end;
$$;

-- 1. One place that adds a member from an invitation, used by both the explicit and the automatic path.
create function private.join_via_invitation(
  p_invitation private.invitations,
  p_user_id uuid,
  p_automatic boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if exists (
    select 1 from public.organization_members as m
    where m.organization_id = p_invitation.organization_id and m.user_id = p_user_id
  ) then
    raise exception 'You are already a member of this organization' using errcode = '23505';
  end if;

  select o.name into v_name from public.organizations as o where o.id = p_invitation.organization_id;
  perform private.assert_no_duplicate_name(v_name, p_user_id, null);

  insert into public.organization_members (organization_id, user_id, role)
  values (p_invitation.organization_id, p_user_id, p_invitation.role);

  update private.invitations
  set status = 'accepted', resolved_at = now(), resolved_by = p_user_id
  where id = p_invitation.id;

  perform private.audit(p_invitation.organization_id, 'invitation_accepted', p_user_id,
    jsonb_build_object(
      'invitation_id', p_invitation.id,
      'role', p_invitation.role,
      'automatic', p_automatic
    ));
end;
$$;

-- 2. The explicit accept keeps its checks and now shares the join above.
create or replace function public.accept_invitation(p_invitation_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_email text := private.confirmed_email();
  v_invitation private.invitations%rowtype;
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

  perform private.join_via_invitation(v_invitation, v_uid, false);

  return v_invitation.organization_id;
end;
$$;

-- 3. The automatic path. It only ever looks at auto_join invitations addressed to the caller's confirmed
-- e-mail, does nothing while a required second factor is missing, and skips (leaves pending) any
-- invitation that cannot be applied, such as one whose organization name clashes with another the
-- person is in.
create function public.claim_my_invitations()
returns table (
  claimed_organization_id uuid,
  claimed_organization_name text,
  claimed_role text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.current_uid();
  v_email text := private.confirmed_email();
  v_invitation private.invitations%rowtype;
begin
  if v_email is null or not private.mfa_ok() then
    return;
  end if;

  for v_invitation in
    select i.*
    from private.invitations as i
    join public.organizations as o on o.id = i.organization_id
    where i.status = 'pending'
      and i.auto_join
      and i.email = v_email
      and i.expires_at > now()
      and o.deleted_at is null
    order by i.created_at, i.id
    for update of i skip locked
  loop
    begin
      perform private.join_via_invitation(v_invitation, v_uid, true);

      claimed_organization_id := v_invitation.organization_id;
      claimed_role := v_invitation.role;
      select o.name into claimed_organization_name
      from public.organizations as o
      where o.id = v_invitation.organization_id;

      return next;
    exception
      when unique_violation then
        null;
    end;
  end loop;
end;
$$;

-- 4. No e-mail for membership changes.
drop trigger organization_members_notify_admin on public.organization_members;
drop function private.notify_admin_grant();
delete from private.notifications where kind = 'admin_granted' and sent_at is null;

-- 5. Grants.
revoke all on function private.join_via_invitation(private.invitations, uuid, boolean)
  from public, anon, authenticated, service_role;

revoke all on function public.create_invitation(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_invitation(uuid, text, text) to authenticated;

revoke all on function public.claim_my_invitations() from public, anon, authenticated, service_role;
grant execute on function public.claim_my_invitations() to authenticated;
