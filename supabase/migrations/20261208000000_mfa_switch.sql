-- Phase 4 of docs/MULTI_TENANCY_PLAN.md: the multi-factor switch.
--
-- Until now private.mfa_enforced() was a stub that returned false. It now reads one row of
-- private.security_settings, which only an operator can change (SQL editor, no client grants).
-- Turning enforcement ON is refused unless every organization owner has a verified authenticator,
-- including owners of organizations in their deletion grace period (they can still restore), so the
-- switch can never lock an organization out of its own data. Turning it OFF is always allowed.
--
-- The shipped default is OFF, so deploying this migration changes nothing by itself. A missing
-- settings row means ON (fail closed).

create table private.security_settings (
  id boolean primary key default true,
  mfa_enforced boolean not null default false,
  changed_at timestamptz not null default now(),
  constraint security_settings_single_row check (id)
);

alter table private.security_settings enable row level security;
revoke all on table private.security_settings from public, anon, authenticated, service_role;

insert into private.security_settings (id, mfa_enforced) values (true, false);

create or replace function private.mfa_enforced()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.mfa_enforced from private.security_settings as s where s.id), true);
$$;

comment on function private.mfa_enforced() is
  'Reads private.security_settings. A missing row enforces (fail closed). Operators change it with private.enable_mfa_enforcement() and private.disable_mfa_enforcement().';

create function private.enable_mfa_enforcement()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_blockers text;
begin
  select string_agg(o.name || ' (owner ' || coalesce(lower(u.email), 'unknown') || ')', '; ' order by o.name)
  into v_blockers
  from public.organizations as o
  join public.organization_members as m on m.organization_id = o.id and m.role = 'owner'
  left join auth.users as u on u.id = m.user_id
  where not exists (
      select 1
      from auth.mfa_factors as f
      where f.user_id = m.user_id and f.factor_type = 'totp' and f.status = 'verified'
    );

  if v_blockers is not null then
    raise exception
      'Not enabled. These organization owners have no verified authenticator yet: %. Ask them to sign in and finish setup first.',
      v_blockers
      using errcode = 'P0001';
  end if;

  update private.security_settings set mfa_enforced = true, changed_at = now() where id;

  return 'Multi-factor authentication is now required for every sign-in to organization data.';
end;
$$;

create function private.disable_mfa_enforcement()
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.security_settings set mfa_enforced = false, changed_at = now() where id;

  return 'Multi-factor authentication is no longer required. Re-enable it as soon as the incident is resolved.';
end;
$$;

-- The app asks this so it knows whether to send a user without an authenticator to setup.
create function public.mfa_required()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.mfa_enforced();
$$;

revoke all on function
  private.enable_mfa_enforcement(),
  private.disable_mfa_enforcement(),
  public.mfa_required()
  from public, anon, authenticated, service_role;

grant execute on function public.mfa_required() to authenticated;
