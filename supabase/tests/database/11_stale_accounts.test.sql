begin;

create extension if not exists pgtap with schema extensions;

select * from no_plan();

create function public.zz_u(n integer) returns uuid language sql immutable as
$$ select ('1a000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

create function public.zz_as(p_uid uuid) returns void language plpgsql as
$$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

grant execute on function public.zz_u(integer), public.zz_as(uuid) to authenticated, anon;

-- u1  owner of an organization                           (kept: member)
-- u2  removed from everything, signed in 40 days ago     (listed)
-- u3  removed, signed in 10 days ago                     (kept: recent)
-- u4  never confirmed, created 20 days ago               (listed)
-- u5  never confirmed, created 5 days ago                (kept: recent)
-- u6  removed, idle 40 days, but invited again           (kept: waiting invitation)
-- u7  removed, idle 40 days, but may create organizations (kept: creation grant)
-- u8  member of an organization in its deletion grace    (kept: member)
-- u9  removed, idle 40 days, expired invitation only     (listed)
-- u10 removed, idle 40 days, is asked to take ownership  (kept: transfer)
insert into auth.users (id, aud, role, email, email_confirmed_at, created_at, last_sign_in_at)
values
  (public.zz_u(1), 'authenticated', 'authenticated', 'u1@example.com', now() - interval '90 days', now() - interval '90 days', now()),
  (public.zz_u(2), 'authenticated', 'authenticated', 'u2@example.com', now() - interval '90 days', now() - interval '90 days', now() - interval '40 days'),
  (public.zz_u(3), 'authenticated', 'authenticated', 'u3@example.com', now() - interval '90 days', now() - interval '90 days', now() - interval '10 days'),
  (public.zz_u(4), 'authenticated', 'authenticated', 'u4@example.com', null, now() - interval '20 days', null),
  (public.zz_u(5), 'authenticated', 'authenticated', 'u5@example.com', null, now() - interval '5 days', null),
  (public.zz_u(6), 'authenticated', 'authenticated', 'u6@example.com', now() - interval '90 days', now() - interval '90 days', now() - interval '40 days'),
  (public.zz_u(7), 'authenticated', 'authenticated', 'u7@example.com', now() - interval '90 days', now() - interval '90 days', now() - interval '40 days'),
  (public.zz_u(8), 'authenticated', 'authenticated', 'u8@example.com', now() - interval '90 days', now() - interval '90 days', now() - interval '40 days'),
  (public.zz_u(9), 'authenticated', 'authenticated', 'u9@example.com', now() - interval '90 days', now() - interval '90 days', now() - interval '40 days'),
  (public.zz_u(10), 'authenticated', 'authenticated', 'u10@example.com', now() - interval '90 days', now() - interval '90 days', now() - interval '40 days');

insert into public.organizations (id, name, created_by)
values ('ab000000-0000-4000-8000-000000000001', 'Stale Org', public.zz_u(1)),
       ('ab000000-0000-4000-8000-000000000002', 'Grace Org', public.zz_u(8));

insert into public.organization_members (organization_id, user_id, role)
values ('ab000000-0000-4000-8000-000000000001', public.zz_u(1), 'owner'),
       ('ab000000-0000-4000-8000-000000000002', public.zz_u(8), 'owner');

update public.organizations
set deleted_at = now(), purge_after = now() + interval '7 days'
where id = 'ab000000-0000-4000-8000-000000000002';

insert into private.invitations (organization_id, email, role, invited_by, expires_at)
values ('ab000000-0000-4000-8000-000000000001', 'u6@example.com', 'member', public.zz_u(1), now() + interval '7 days'),
       ('ab000000-0000-4000-8000-000000000001', 'u9@example.com', 'member', public.zz_u(1), now() - interval '1 day');

insert into private.creation_grants (email, remaining) values ('u7@example.com', 1);

insert into private.ownership_transfers (organization_id, from_user, to_user)
values ('ab000000-0000-4000-8000-000000000001', public.zz_u(1), public.zz_u(10));

-- ===== Who may call it =====

select public.zz_as(public.zz_u(1));
select throws_ok($$select * from public.stale_accounts()$$, '42501', null, 'a signed-in user cannot list stale accounts');
reset role;
select is(has_function_privilege('anon', 'public.stale_accounts(integer)', 'execute'), false, 'anon cannot list stale accounts');
select is(has_function_privilege('service_role', 'public.stale_accounts(integer)', 'execute'), true, 'the service role can');

-- ===== Exactly the right accounts are listed =====

set local role service_role;
select is(
  (select string_agg('u' || right(stale_user_id::text, 1), ',' order by stale_user_id) from public.stale_accounts(50) where stale_user_id::text like '1a000000-0000-4000-8000-0000000000%' and stale_user_id <> public.zz_u(10)),
  'u2,u4,u9',
  'only the removed idle account, the account that never finished sign-up, and the one with only an expired invitation are listed'
);
reset role;

select is(
  (select count(*) from public.stale_accounts(50) where stale_user_id in (public.zz_u(1), public.zz_u(3), public.zz_u(5), public.zz_u(6), public.zz_u(7), public.zz_u(8), public.zz_u(10))),
  0::bigint,
  'members, recent accounts, invited people, people allowed to create organizations, and people in a transfer are all kept'
);

-- ===== The list is bounded =====

select is((select count(*) from public.stale_accounts(1)), 1::bigint, 'a limit of one returns one account');

-- ===== Deleting a listed account leaves the organization's history intact =====

select public.zz_as(public.zz_u(1));
select lives_ok($$select public.create_invitation('ab000000-0000-4000-8000-000000000001', 'later@example.com', 'member')$$, 'the owner invites someone, so the audit log has an entry naming the inviter');
reset role;
select set_config('test.audit_before', (select count(*)::text from public.organization_audit_log where organization_id = 'ab000000-0000-4000-8000-000000000001'), true);
delete from auth.users where id = public.zz_u(2);
select is((select count(*) from auth.users where id = public.zz_u(2)), 0::bigint, 'a listed account can be deleted');
select is((select count(*) from public.organizations where id = 'ab000000-0000-4000-8000-000000000001'), 1::bigint, 'and nothing else is touched');
select is((select count(*)::text from public.organization_audit_log where organization_id = 'ab000000-0000-4000-8000-000000000001'), current_setting('test.audit_before'), 'the audit log keeps its entries');

select * from finish();

rollback;
