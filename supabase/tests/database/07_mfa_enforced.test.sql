begin;

create extension if not exists pgtap with schema extensions;

select * from no_plan();

create function public.zz_u(n integer) returns uuid language sql immutable as
$$ select ('1a000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

create function public.zz_as(p_uid uuid, p_aal text default 'aal1', p_amr_age integer default null)
returns void language plpgsql as
$$
begin
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_uid, 'role', 'authenticated', 'aal', p_aal,
    'amr', case when p_amr_age is null then '[]'::jsonb
      else jsonb_build_array(jsonb_build_object('method', 'totp',
        'timestamp', extract(epoch from now())::bigint - p_amr_age)) end)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

grant execute on function public.zz_u(integer), public.zz_as(uuid, text, integer) to authenticated;

insert into auth.users (id, aud, role, email, email_confirmed_at)
select public.zz_u(n), 'authenticated', 'authenticated', 'u' || n || '@example.com', now()
from generate_series(1, 6) as n;

insert into public.organizations (id, name, created_by)
values ('5b000000-0000-4000-8000-000000000001', 'Secure Org', public.zz_u(1));

insert into public.organization_members (organization_id, user_id, role)
values ('5b000000-0000-4000-8000-000000000001', public.zz_u(1), 'owner'),
       ('5b000000-0000-4000-8000-000000000001', public.zz_u(2), 'admin'),
       ('5b000000-0000-4000-8000-000000000001', public.zz_u(3), 'member'),
       ('5b000000-0000-4000-8000-000000000001', public.zz_u(5), 'admin');

insert into public.boards (id, organization_id, name, deadline)
values ('5c000000-0000-4000-8000-000000000001', '5b000000-0000-4000-8000-000000000001', 'Secure Board', current_date + 10);

insert into private.creation_grants (email, remaining) values ('u4@example.com', 3);
insert into private.invitations (id, organization_id, email, role, invited_by)
values ('5f000000-0000-4000-8000-000000000001', '5b000000-0000-4000-8000-000000000001', 'u6@example.com', 'member', public.zz_u(1));

-- Before enforcement (the state shipped in Phase 2), no session needs MFA.
select public.zz_as(public.zz_u(3));
select is((select count(*) from public.boards where organization_id = '5b000000-0000-4000-8000-000000000001'), 1::bigint, 'before enforcement a member at aal1 reads data');
select public.zz_as(public.zz_u(2));
select lives_ok($$select public.create_invitation('5b000000-0000-4000-8000-000000000001', 'pre@example.com', 'admin')$$, 'before enforcement an admin invite needs no authenticator confirmation');

-- Switch enforcement on through the real setting, for this transaction only (it is rolled back).
reset role;
update private.security_settings set mfa_enforced = true;

-- ===== aal1 sessions read nothing, whatever the role =====

select public.zz_as(public.zz_u(3));
select is((select count(*) from public.boards where organization_id = '5b000000-0000-4000-8000-000000000001'), 0::bigint, 'a member at aal1 reads no data once enforcement is on');
select is(private.is_org_reader('5b000000-0000-4000-8000-000000000001'), false, 'a member at aal1 is not a reader');
select is((select count(*) from public.organizations where id = '5b000000-0000-4000-8000-000000000001'), 1::bigint, 'but the member still sees the organization name, so the app can ask for a second factor');
select is((select count(*) from public.organization_members where user_id = public.zz_u(3)), 1::bigint, 'and its own membership, for the same reason');

select public.zz_as(public.zz_u(2));
select is((select count(*) from public.boards where organization_id = '5b000000-0000-4000-8000-000000000001'), 0::bigint, 'an admin at aal1 reads no data');
select throws_ok($$select public.create_board('5b000000-0000-4000-8000-000000000001', 'Blocked', 'Engineering', current_date, 1)$$, 'P0001', 'Organization not found', 'an admin at aal1 cannot write');
select throws_ok($$select public.create_invitation('5b000000-0000-4000-8000-000000000001', 'x@example.com', 'member')$$, 'P0001', 'Organization not found', 'an admin at aal1 cannot invite');
select throws_ok($$select * from public.list_members('5b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Organization not found', 'an admin at aal1 cannot list members');
select throws_ok($$select * from public.list_audit_log('5b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Organization not found', 'an admin at aal1 cannot read the audit log');
select is((select count(*) from public.organization_audit_log), 0::bigint, 'an admin at aal1 reads no audit rows directly');
select is(private.can_use_storage_object('job-specs', '5c000000-0000-4000-8000-000000000001/job-spec.pdf', 'read'), false, 'an admin at aal1 cannot read storage');

-- ===== Accepting an invitation and creating an organization need aal2 =====

select public.zz_as(public.zz_u(6));
select is((select count(*) from public.my_pending_invitations()), 1::bigint, 'an invitee at aal1 can still see invitations, so the app can show them');
select throws_ok($$select public.accept_invitation('5f000000-0000-4000-8000-000000000001')$$, '42501', 'Recent authenticator confirmation is required', 'accepting an invitation at aal1 is refused');

select public.zz_as(public.zz_u(4), 'aal1');
select throws_ok($$select public.create_organization('Secure Two')$$, '42501', 'Recent authenticator confirmation is required', 'creating an organization at aal1 is refused');
select public.zz_as(public.zz_u(4), 'aal2', 3600);
select throws_ok($$select public.create_organization('Secure Two')$$, '42501', 'Recent authenticator confirmation is required', 'creating an organization with a stale confirmation is refused');
select public.zz_as(public.zz_u(4), 'aal2', 60);
select lives_ok($$select public.create_organization('Secure Two')$$, 'creating an organization with a fresh confirmation works');

select public.zz_as(public.zz_u(6), 'aal2');
select lives_ok($$select public.accept_invitation('5f000000-0000-4000-8000-000000000001')$$, 'accepting at aal2 works (the member role needs no fresh confirmation)');

-- ===== aal2 admins and owners =====

select public.zz_as(public.zz_u(3), 'aal2');
select is((select count(*) from public.boards where organization_id = '5b000000-0000-4000-8000-000000000001'), 1::bigint, 'a member at aal2 reads data');
select throws_ok($$select public.create_board('5b000000-0000-4000-8000-000000000001', 'Blocked', 'Engineering', current_date, 1)$$, '42501', 'You do not have permission to change this organization', 'a member at aal2 still cannot write');

select public.zz_as(public.zz_u(2), 'aal2', null);
select is((select count(*) from public.boards where organization_id = '5b000000-0000-4000-8000-000000000001'), 1::bigint, 'an admin at aal2 reads data');
select lives_ok($$select public.create_board('5b000000-0000-4000-8000-000000000001', 'Allowed', 'Engineering', current_date, 1)$$, 'an admin at aal2 can write ordinary data without a fresh confirmation');
select lives_ok($$select public.create_invitation('5b000000-0000-4000-8000-000000000001', 'm@example.com', 'member')$$, 'inviting a member needs no fresh confirmation');
select throws_ok($$select public.create_invitation('5b000000-0000-4000-8000-000000000001', 'a@example.com', 'admin')$$, '42501', 'Recent authenticator confirmation is required', 'inviting an admin needs a fresh confirmation');
select throws_ok($$select public.change_member_role('5b000000-0000-4000-8000-000000000001', public.zz_u(3), 'admin')$$, '42501', 'Recent authenticator confirmation is required', 'promoting to admin needs a fresh confirmation');
select throws_ok($$select public.remove_member('5b000000-0000-4000-8000-000000000001', public.zz_u(5))$$, '42501', 'Recent authenticator confirmation is required', 'removing an admin needs a fresh confirmation');

select public.zz_as(public.zz_u(2), 'aal2', 3600);
select throws_ok($$select public.create_invitation('5b000000-0000-4000-8000-000000000001', 'a@example.com', 'admin')$$, '42501', 'Recent authenticator confirmation is required', 'a confirmation older than five minutes does not count');

select public.zz_as(public.zz_u(2), 'aal2', 60);
select lives_ok($$select public.create_invitation('5b000000-0000-4000-8000-000000000001', 'a@example.com', 'admin')$$, 'a fresh confirmation allows an admin invite');
select lives_ok($$select public.change_member_role('5b000000-0000-4000-8000-000000000001', public.zz_u(3), 'admin')$$, 'a fresh confirmation allows promoting to admin');
select lives_ok($$select public.remove_member('5b000000-0000-4000-8000-000000000001', public.zz_u(5))$$, 'a fresh confirmation allows removing an admin');

-- A forged claim is not enough: the amr entry must be a recent authenticator method.
select set_config('request.jwt.claims', jsonb_build_object('sub', public.zz_u(2), 'role', 'authenticated', 'aal', 'aal2',
  'amr', jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint)))::text, true);
select throws_ok($$select public.create_invitation('5b000000-0000-4000-8000-000000000001', 'b@example.com', 'admin')$$, '42501', 'Recent authenticator confirmation is required', 'a recent password sign-in is not an authenticator confirmation');
select set_config('request.jwt.claims', jsonb_build_object('sub', public.zz_u(2), 'role', 'authenticated', 'aal', 'aal2',
  'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', 'not-a-number')))::text, true);
select throws_ok($$select public.create_invitation('5b000000-0000-4000-8000-000000000001', 'b@example.com', 'admin')$$, '42501', 'Recent authenticator confirmation is required', 'a malformed timestamp is not an authenticator confirmation');
select set_config('request.jwt.claims', jsonb_build_object('sub', public.zz_u(2), 'role', 'authenticated', 'aal', 'aal2', 'amr', 'totp')::text, true);
select throws_ok($$select public.create_invitation('5b000000-0000-4000-8000-000000000001', 'b@example.com', 'admin')$$, '42501', 'Recent authenticator confirmation is required', 'a malformed amr claim is not an authenticator confirmation');

-- ===== Owner actions =====

select public.zz_as(public.zz_u(1), 'aal2', 3600);
select throws_ok($$select public.rename_organization('5b000000-0000-4000-8000-000000000001', 'Secure Renamed')$$, '42501', 'Recent authenticator confirmation is required', 'renaming needs a fresh confirmation');
select throws_ok($$select public.delete_organization('5b000000-0000-4000-8000-000000000001', 'Secure Org')$$, '42501', 'Recent authenticator confirmation is required', 'deleting needs a fresh confirmation');
select throws_ok($$select public.request_ownership_transfer('5b000000-0000-4000-8000-000000000001', public.zz_u(2))$$, '42501', 'Recent authenticator confirmation is required', 'transferring needs a fresh confirmation');

select public.zz_as(public.zz_u(1), 'aal2', 30);
select throws_ok($$select public.request_ownership_transfer('5b000000-0000-4000-8000-000000000001', public.zz_u(2))$$, '22023', 'The new owner must set up an authenticator first', 'ownership cannot go to an admin without an authenticator');

reset role;
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), public.zz_u(2), 'phone', 'totp', 'verified', now(), now());

select public.zz_as(public.zz_u(1), 'aal2', 30);
select lives_ok($$select public.request_ownership_transfer('5b000000-0000-4000-8000-000000000001', public.zz_u(2))$$, 'ownership can go to an admin with a verified authenticator');
select lives_ok($$select public.rename_organization('5b000000-0000-4000-8000-000000000001', 'Secure Renamed')$$, 'renaming works with a fresh confirmation');

select public.zz_as(public.zz_u(2), 'aal1');
select throws_ok($$select public.accept_ownership_transfer('5b000000-0000-4000-8000-000000000001')$$, '42501', 'Recent authenticator confirmation is required', 'accepting a transfer at aal1 is refused');
select public.zz_as(public.zz_u(2), 'aal2', 3600);
select throws_ok($$select public.accept_ownership_transfer('5b000000-0000-4000-8000-000000000001')$$, '42501', 'Recent authenticator confirmation is required', 'accepting a transfer with a stale confirmation is refused');
select public.zz_as(public.zz_u(2), 'aal2', 20);
select lives_ok($$select public.accept_ownership_transfer('5b000000-0000-4000-8000-000000000001')$$, 'accepting a transfer with a fresh confirmation works');

select public.zz_as(public.zz_u(2), 'aal2', 20);
select lives_ok($$select public.delete_organization('5b000000-0000-4000-8000-000000000001', 'Secure Renamed')$$, 'the new owner can delete with a fresh confirmation');
select public.zz_as(public.zz_u(2), 'aal1');
select throws_ok($$select public.restore_organization('5b000000-0000-4000-8000-000000000001')$$, '42501', 'Recent authenticator confirmation is required', 'restoring at aal1 is refused');
select public.zz_as(public.zz_u(2), 'aal2', 20);
select lives_ok($$select public.restore_organization('5b000000-0000-4000-8000-000000000001')$$, 'restoring with a fresh confirmation works');

select * from finish();

rollback;
