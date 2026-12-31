begin;

create extension if not exists pgtap with schema extensions;

select * from no_plan();

create function public.zz_u(n integer) returns uuid language sql immutable as
$$ select ('1a000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

create function public.zz_as(p_uid uuid, p_aal text default 'aal1')
returns void language plpgsql as
$$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

grant execute on function public.zz_u(integer), public.zz_as(uuid, text) to authenticated, anon;

insert into auth.users (id, aud, role, email, email_confirmed_at)
select public.zz_u(n), 'authenticated', 'authenticated', 'u' || n || '@example.com', now()
from generate_series(1, 4) as n;

-- Two organizations whose owners are u1 and u2, one deleted organization whose owner is u3.
insert into public.organizations (id, name, created_by, deleted_at, purge_after)
values ('9b000000-0000-4000-8000-000000000001', 'Switch One', public.zz_u(1), null, null),
       ('9b000000-0000-4000-8000-000000000002', 'Switch Two', public.zz_u(2), null, null),
       ('9b000000-0000-4000-8000-000000000003', 'Switch Gone', public.zz_u(3), now(), now() + interval '7 days');

insert into public.organization_members (organization_id, user_id, role)
values ('9b000000-0000-4000-8000-000000000001', public.zz_u(1), 'owner'),
       ('9b000000-0000-4000-8000-000000000001', public.zz_u(4), 'member'),
       ('9b000000-0000-4000-8000-000000000002', public.zz_u(2), 'owner'),
       ('9b000000-0000-4000-8000-000000000003', public.zz_u(3), 'owner');

-- The shipped default is off, so deploying the migration changes nothing by itself.
select is((select mfa_enforced from private.security_settings), false, 'the shipped default is off');
select is(private.mfa_enforced(), false, 'enforcement is off by default');

-- Nobody but an operator can reach the switch.
select public.zz_as(public.zz_u(1));
select throws_ok($$select private.enable_mfa_enforcement()$$, '42501', null, 'a signed-in user cannot enable enforcement');
select throws_ok($$select private.disable_mfa_enforcement()$$, '42501', null, 'a signed-in user cannot disable enforcement');
select throws_ok($$update private.security_settings set mfa_enforced = true$$, '42501', null, 'a signed-in user cannot write the setting');
select throws_ok($$select * from private.security_settings$$, '42501', null, 'a signed-in user cannot read the setting table');
select is(public.mfa_required(), false, 'a signed-in user can ask whether MFA is required');
set local role anon;
select throws_ok($$select public.mfa_required()$$, '42501', null, 'anon cannot ask');
select throws_ok($$select private.enable_mfa_enforcement()$$, '42501', null, 'anon cannot enable enforcement');
reset role;

-- Enabling is refused while any live organization owner lacks a verified authenticator.
select throws_ok(
  $$select private.enable_mfa_enforcement()$$,
  'P0001', null,
  'enabling is refused while owners have no authenticator'
);
select is(private.mfa_enforced(), false, 'a refused attempt leaves enforcement off');

insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), public.zz_u(1), 'phone', 'totp', 'verified', now(), now()),
       (gen_random_uuid(), public.zz_u(2), 'phone', 'totp', 'unverified', now(), now());

select throws_ok($$select private.enable_mfa_enforcement()$$, 'P0001', null, 'an unverified authenticator does not count');

update auth.mfa_factors set status = 'verified' where user_id = public.zz_u(2);

select throws_ok($$select private.enable_mfa_enforcement()$$, 'P0001', null, 'the owner of a deleted organization (no authenticator) still blocks, so a restore cannot lock anyone out');

update public.organizations set deleted_at = null, purge_after = null where id = '9b000000-0000-4000-8000-000000000003';
delete from public.organizations where id = '9b000000-0000-4000-8000-000000000003';

select matches(private.enable_mfa_enforcement(), 'now required', 'with every owner enrolled, enabling works');
select is(private.mfa_enforced(), true, 'enforcement is on');

select public.zz_as(public.zz_u(1));
select is(public.mfa_required(), true, 'the app is told MFA is required');
select is((select count(*) from public.boards where organization_id = '9b000000-0000-4000-8000-000000000001'), 0::bigint, 'an aal1 session now reads nothing');
select public.zz_as(public.zz_u(1), 'aal2');
select is(private.org_role('9b000000-0000-4000-8000-000000000001'), 'owner', 'an aal2 session works');
select public.zz_as(public.zz_u(4), 'aal1');
select is(private.org_role('9b000000-0000-4000-8000-000000000001'), 'member', 'the role lookup itself does not need aal2, so the app can show who the user is');
select is(private.is_org_reader('9b000000-0000-4000-8000-000000000001'), false, 'but a member at aal1 is not a reader');
reset role;

-- Disabling is always allowed, even with unenrolled owners (incident recovery).
delete from auth.mfa_factors;
select matches(private.disable_mfa_enforcement(), 'no longer required', 'disabling always works');
select is(private.mfa_enforced(), false, 'enforcement is off again');

-- Fail closed: a missing row enforces.
delete from private.security_settings;
select is(private.mfa_enforced(), true, 'a missing settings row enforces MFA');
select is(public.mfa_required(), true, 'and the app is told so');

-- The single-row constraint holds.
select lives_ok($$insert into private.security_settings (id, mfa_enforced) values (true, false)$$, 'the row can be recreated');
select throws_ok($$insert into private.security_settings (id, mfa_enforced) values (false, false)$$, '23514', null, 'only one settings row can exist');
select throws_ok($$insert into private.security_settings (id, mfa_enforced) values (true, true)$$, '23505', null, 'the settings row cannot be duplicated');

select * from finish();

rollback;
