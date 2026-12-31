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

grant execute on function public.zz_u(integer), public.zz_as(uuid, text, integer) to authenticated, anon;

insert into auth.users (id, aud, role, email, email_confirmed_at)
select public.zz_u(n), 'authenticated', 'authenticated', 'u' || n || '@example.com',
       case when n = 9 then null else now() end
from generate_series(1, 10) as n;

-- Invite Org: u1 owner, u2 admin, u3 member, u6 admin. u8 owns an organization with a clashing name.
insert into public.organizations (id, name, created_by)
values
  ('2b000000-0000-4000-8000-000000000001', 'Invite Org', public.zz_u(1)),
  ('2b000000-0000-4000-8000-000000000002', 'invite  ORG', public.zz_u(8));

insert into public.organization_members (organization_id, user_id, role)
values
  ('2b000000-0000-4000-8000-000000000001', public.zz_u(1), 'owner'),
  ('2b000000-0000-4000-8000-000000000001', public.zz_u(2), 'admin'),
  ('2b000000-0000-4000-8000-000000000001', public.zz_u(3), 'member'),
  ('2b000000-0000-4000-8000-000000000001', public.zz_u(6), 'admin'),
  ('2b000000-0000-4000-8000-000000000002', public.zz_u(8), 'owner');

-- ===== Who may invite, and what =====

select public.zz_as(public.zz_u(3));
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'x@example.com', 'member')$$, '42501', 'You do not have permission to change this organization', 'a member cannot invite');

select public.zz_as(public.zz_u(4));
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'x@example.com', 'member')$$, 'P0001', 'Organization not found', 'an outsider cannot invite and learns nothing about the organization');

select public.zz_as(public.zz_u(2));
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'x@example.com', 'owner')$$, '22023', 'Invitations can only grant admin or member', 'an invitation can never grant owner');
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'x@example.com', null)$$, '22023', 'Invitations can only grant admin or member', 'an invitation needs a role');
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'not-an-email', 'member')$$, '22023', 'Enter a valid e-mail address', 'invalid e-mail addresses are refused');
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'a b@example.com', 'member')$$, '22023', 'Enter a valid e-mail address', 'e-mail addresses with spaces are refused');
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'U3@Example.com', 'member')$$, '23505', 'This person is already a member', 'an existing member cannot be invited, whatever the letter case');

do $$ begin perform set_config('test.inv_a', public.create_invitation('2b000000-0000-4000-8000-000000000001', '  U5@Example.COM ', 'member')::text, true); end $$;

reset role;
select is((select email from private.invitations where id = current_setting('test.inv_a')::uuid), 'u5@example.com', 'the e-mail address is stored trimmed and lower case');
select is((select expires_at - created_at from private.invitations where id = current_setting('test.inv_a')::uuid), interval '7 days', 'invitations expire after seven days');

select public.zz_as(public.zz_u(2));
select is(public.create_invitation('2b000000-0000-4000-8000-000000000001', 'u5@example.com', 'admin'), current_setting('test.inv_a')::uuid, 'inviting the same address again updates the pending invitation');
select is((select count(*) from public.list_invitations('2b000000-0000-4000-8000-000000000001') where invitation_email = 'u5@example.com' and invitation_role = 'admin'), 1::bigint, 'the pending invitation now grants admin');
select is((select count(*) from public.list_invitations('2b000000-0000-4000-8000-000000000001')), 1::bigint, 'there is exactly one pending invitation');

select public.zz_as(public.zz_u(3));
select throws_ok($$select * from public.list_invitations('2b000000-0000-4000-8000-000000000001')$$, '42501', null, 'a member cannot list invitations');
select throws_ok($$select * from private.invitations$$, '42501', null, 'invitations cannot be read directly');
select throws_ok($$select * from private.creation_grants$$, '42501', null, 'creation grants cannot be read directly');
select throws_ok($$select * from private.rate_limits$$, '42501', null, 'rate limit counters cannot be read directly');

set local role anon;
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'x@example.com', 'member')$$, '42501', null, 'anon cannot invite');
select throws_ok($$select * from public.my_pending_invitations()$$, '42501', null, 'anon cannot list invitations');
reset role;

-- ===== Seeing and accepting =====

select public.zz_as(public.zz_u(5));
select is((select count(*) from public.my_pending_invitations()), 1::bigint, 'the invitee sees the pending invitation');
select is((select organization_name from public.my_pending_invitations()), 'Invite Org', 'the invitation shows the organization name');
select is((select invitation_role from public.my_pending_invitations()), 'admin', 'the invitation shows the role');
select is((select invited_by_email from public.my_pending_invitations()), 'u2@example.com', 'the invitation shows who invited');
select is(private.org_role('2b000000-0000-4000-8000-000000000001'), null, 'a pending invitation grants nothing yet');

select public.zz_as(public.zz_u(4));
select is((select count(*) from public.my_pending_invitations()), 0::bigint, 'another user sees no invitations');
select throws_ok($$select public.accept_invitation(current_setting('test.inv_a')::uuid)$$, 'P0001', 'Invitation not found', 'a different user cannot accept someone else''s invitation');
select throws_ok($$select public.decline_invitation(current_setting('test.inv_a')::uuid)$$, 'P0001', 'Invitation not found', 'a different user cannot decline someone else''s invitation');

select public.zz_as(public.zz_u(2));
select lives_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'u9@example.com', 'member')$$, 'an address can be invited before it is confirmed');
select public.zz_as(public.zz_u(9));
select is((select count(*) from public.my_pending_invitations()), 0::bigint, 'an unconfirmed account sees no invitations');

select public.zz_as(public.zz_u(5));
select is(public.accept_invitation(current_setting('test.inv_a')::uuid), '2b000000-0000-4000-8000-000000000001'::uuid, 'the invitee accepts and gets the organization id');
select is(private.org_role('2b000000-0000-4000-8000-000000000001'), 'admin', 'the invitee now has the invited role');
select throws_ok($$select public.accept_invitation(current_setting('test.inv_a')::uuid)$$, 'P0001', 'Invitation not found', 'an accepted invitation cannot be replayed');
select is((select count(*) from public.my_pending_invitations()), 0::bigint, 'an accepted invitation is no longer pending');

reset role;
select is((select status from private.invitations where id = current_setting('test.inv_a')::uuid), 'accepted', 'the invitation is marked accepted');
select is((select resolved_by from private.invitations where id = current_setting('test.inv_a')::uuid), public.zz_u(5), 'the acceptor is recorded');
select is((select count(*) from public.organization_audit_log where organization_id = '2b000000-0000-4000-8000-000000000001' and action in ('invitation_created', 'invitation_accepted', 'member_added')), 9::bigint, 'creation, renewal, acceptance, and every membership are audited (4 fixture members, 3 invitations, 1 acceptance, 1 new member)');

-- ===== Expiry, revoking, declining =====

select public.zz_as(public.zz_u(2));
do $$ begin perform set_config('test.inv_b', public.create_invitation('2b000000-0000-4000-8000-000000000001', 'u4@example.com', 'member')::text, true); end $$;

reset role;
update private.invitations set expires_at = now() - interval '1 minute' where id = current_setting('test.inv_b')::uuid;

select public.zz_as(public.zz_u(4));
select is((select count(*) from public.my_pending_invitations()), 0::bigint, 'an expired invitation is not shown');
select throws_ok($$select public.accept_invitation(current_setting('test.inv_b')::uuid)$$, 'P0001', 'Invitation not found', 'an expired invitation cannot be accepted');

select public.zz_as(public.zz_u(2));
select is((select count(*) from public.list_invitations('2b000000-0000-4000-8000-000000000001') where expired), 1::bigint, 'admins still see the expired invitation, flagged');
select is(public.create_invitation('2b000000-0000-4000-8000-000000000001', 'u4@example.com', 'member'), current_setting('test.inv_b')::uuid, 'inviting again renews an expired invitation');

select public.zz_as(public.zz_u(4));
select is((select count(*) from public.my_pending_invitations()), 1::bigint, 'the renewed invitation is visible again');

select public.zz_as(public.zz_u(3));
select throws_ok($$select public.revoke_invitation(current_setting('test.inv_b')::uuid)$$, '42501', null, 'a member cannot revoke an invitation');
select public.zz_as(public.zz_u(7));
select throws_ok($$select public.revoke_invitation(current_setting('test.inv_b')::uuid)$$, 'P0001', 'Organization not found', 'an outsider cannot revoke an invitation');

select public.zz_as(public.zz_u(2));
select lives_ok($$select public.revoke_invitation(current_setting('test.inv_b')::uuid)$$, 'an admin can revoke an invitation');
select throws_ok($$select public.revoke_invitation(current_setting('test.inv_b')::uuid)$$, 'P0001', 'Invitation not found', 'a revoked invitation cannot be revoked twice');

select public.zz_as(public.zz_u(4));
select throws_ok($$select public.accept_invitation(current_setting('test.inv_b')::uuid)$$, 'P0001', 'Invitation not found', 'a revoked invitation cannot be accepted');

select public.zz_as(public.zz_u(2));
do $$ begin perform set_config('test.inv_c', public.create_invitation('2b000000-0000-4000-8000-000000000001', 'u4@example.com', 'member')::text, true); end $$;
select public.zz_as(public.zz_u(4));
select lives_ok($$select public.decline_invitation(current_setting('test.inv_c')::uuid)$$, 'the invitee can decline');
select throws_ok($$select public.accept_invitation(current_setting('test.inv_c')::uuid)$$, 'P0001', 'Invitation not found', 'a declined invitation cannot be accepted');
select throws_ok($$select public.decline_invitation(current_setting('test.inv_c')::uuid)$$, 'P0001', 'Invitation not found', 'a declined invitation cannot be declined twice');

-- ===== Name clash, deleted organization =====

select public.zz_as(public.zz_u(2));
do $$ begin perform set_config('test.inv_d', public.create_invitation('2b000000-0000-4000-8000-000000000001', 'u8@example.com', 'member')::text, true); end $$;

select public.zz_as(public.zz_u(8));
select throws_ok($$select public.accept_invitation(current_setting('test.inv_d')::uuid)$$, '23505', 'You already belong to an organization with this name', 'accepting is refused when the person already belongs to an organization with the same name');

reset role;
update public.organizations set name = 'Different Name' where id = '2b000000-0000-4000-8000-000000000002';
select public.zz_as(public.zz_u(8));
select lives_ok($$select public.accept_invitation(current_setting('test.inv_d')::uuid)$$, 'accepting works once the names no longer clash');

select public.zz_as(public.zz_u(2));
do $$ begin perform set_config('test.inv_e', public.create_invitation('2b000000-0000-4000-8000-000000000001', 'u10@example.com', 'member')::text, true); end $$;

reset role;
update public.organizations set deleted_at = now(), purge_after = now() + interval '7 days' where id = '2b000000-0000-4000-8000-000000000001';

select public.zz_as(public.zz_u(10));
select is((select count(*) from public.my_pending_invitations()), 0::bigint, 'invitations to a deleted organization are hidden');
select throws_ok($$select public.accept_invitation(current_setting('test.inv_e')::uuid)$$, 'P0001', 'Invitation not found', 'invitations to a deleted organization cannot be accepted');
select public.zz_as(public.zz_u(2));
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'new@example.com', 'member')$$, 'P0001', 'Organization not found', 'a deleted organization accepts no new invitations');

reset role;
update public.organizations set deleted_at = null, purge_after = null where id = '2b000000-0000-4000-8000-000000000001';
select public.zz_as(public.zz_u(10));
select is((select count(*) from public.my_pending_invitations()), 1::bigint, 'a restored organization shows its invitations again');

-- ===== Rate limits =====

select public.zz_as(public.zz_u(6));
select lives_ok($q$ do $i$ begin for i in 1..30 loop perform public.create_invitation('2b000000-0000-4000-8000-000000000001', 'rl' || i || '@example.com', 'member'); end loop; end $i$ $q$, 'an admin can send thirty invitations in an hour');
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'rl31@example.com', 'member')$$, 'PT429', 'Too many requests. Try again later.', 'the thirty-first invitation in an hour is refused');

reset role;
insert into private.rate_limits (key, window_start, hits)
values ('invite_org:2b000000-0000-4000-8000-000000000001', to_timestamp(floor(extract(epoch from now()) / 86400) * 86400), 100)
on conflict (key, window_start) do update set hits = 100;

select public.zz_as(public.zz_u(2));
select throws_ok($$select public.create_invitation('2b000000-0000-4000-8000-000000000001', 'org-limit@example.com', 'member')$$, 'PT429', 'Too many requests. Try again later.', 'an organization is limited to a hundred invitations a day');

select * from finish();

rollback;
