-- Every invitation now joins on sign-in, whether or not the address already had an account. A person
-- who is invited again after being removed, or who is added to a second organization, no longer has
-- to open a review page: signing in (or returning to the app) with the invited address, once the
-- address is confirmed and any required second factor is done, is the agreement. A person can still
-- leave any organization, and ignoring an invitation lets it expire after 7 days. Ownership transfers
-- still need an explicit accept.
--
-- This also adds the clean-up list for accounts that belong to nobody any more. Removing a person from
-- an organization never deletes their account (the account is a global identity: they may belong to
-- other organizations or be invited again). The maintenance function deletes an account only when
-- this function lists it.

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

create or replace function public.claim_my_invitations()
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

alter table private.invitations drop column auto_join;

-- Accounts that belong to nobody: no membership in any organization (including one in its deletion
-- grace period), no unexpired invitation waiting for their address, no permission to create an
-- organization, no ownership transfer, and no recent use. An account that never finished sign-up is
-- listed after 14 days, one that was used before after 30 days without signing in.
create function public.stale_accounts(p_limit integer default 20)
returns table (stale_user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id
  from auth.users as u
  where not exists (select 1 from public.organization_members as m where m.user_id = u.id)
    and not exists (
      select 1 from private.ownership_transfers as t where t.from_user = u.id or t.to_user = u.id
    )
    and not exists (
      select 1 from private.invitations as i
      where i.status = 'pending' and i.expires_at > now() and i.email = lower(u.email)
    )
    and not exists (select 1 from private.creation_grants as g where g.email = lower(u.email))
    and case
      when u.email_confirmed_at is null then u.created_at < now() - interval '14 days'
      else coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days'
    end
  order by u.created_at
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

revoke all on function public.create_invitation(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_invitation(uuid, text, text) to authenticated;

revoke all on function public.claim_my_invitations() from public, anon, authenticated, service_role;
grant execute on function public.claim_my_invitations() to authenticated;

revoke all on function public.stale_accounts(integer) from public, anon, authenticated, service_role;
grant execute on function public.stale_accounts(integer) to service_role;
