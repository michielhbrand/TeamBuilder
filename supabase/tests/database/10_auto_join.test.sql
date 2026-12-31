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

-- u4 has not confirmed their address.
insert into auth.users (id, aud, role, email, email_confirmed_at)
select public.zz_u(n), 'authenticated', 'authenticated', 'u' || n || '@example.com',
       case when n = 4 then null else now() end
from generate_series(1, 10) as n;

insert into public.organizations (id, name, created_by)
values
  ('9b000000-0000-4000-8000-000000000001', 'Join Org A', public.zz_u(1)),
  ('9b000000-0000-4000-8000-000000000002', 'Join Org B', public.zz_u(1)),
  ('9b000000-0000-4000-8000-000000000003', 'Clash Name', public.zz_u(7)),
  ('9b000000-0000-4000-8000-000000000004', 'clash  NAME', public.zz_u(1)),
  ('9b000000-0000-4000-8000-000000000005', 'Fine Org', public.zz_u(1)),
  ('9b000000-0000-4000-8000-000000000006', 'Gone Org', public.zz_u(1)),
  ('9b000000-0000-4000-8000-000000000007', 'Secure Join Org', public.zz_u(1)),
  ('9b000000-0000-4000-8000-000000000008', 'Explicit Org', public.zz_u(1));

insert into public.organization_members (organization_id, user_id, role)
values
  ('9b000000-0000-4000-8000-000000000001', public.zz_u(1), 'owner'),
  ('9b000000-0000-4000-8000-000000000002', public.zz_u(1), 'owner'),
  ('9b000000-0000-4000-8000-000000000003', public.zz_u(7), 'owner'),
  ('9b000000-0000-4000-8000-000000000004', public.zz_u(1), 'owner'),
  ('9b000000-0000-4000-8000-000000000005', public.zz_u(1), 'owner'),
  ('9b000000-0000-4000-8000-000000000006', public.zz_u(1), 'owner'),
  ('9b000000-0000-4000-8000-000000000007', public.zz_u(1), 'owner'),
  ('9b000000-0000-4000-8000-000000000008', public.zz_u(1), 'owner');

update public.organizations
set deleted_at = now(), purge_after = now() + interval '7 days'
where id = '9b000000-0000-4000-8000-000000000006';

insert into private.invitations (organization_id, email, role, invited_by, expires_at, auto_join)
values
  ('9b000000-0000-4000-8000-000000000001', 'u3@example.com', 'member', public.zz_u(1), now() + interval '7 days', true),
  ('9b000000-0000-4000-8000-000000000002', 'u3@example.com', 'admin', public.zz_u(1), now() + interval '7 days', true),
  ('9b000000-0000-4000-8000-000000000001', 'u4@example.com', 'member', public.zz_u(1), now() + interval '7 days', true),
  ('9b000000-0000-4000-8000-000000000001', 'u6@example.com', 'member', public.zz_u(1), now() + interval '7 days', true),
  ('9b000000-0000-4000-8000-000000000006', 'u9@example.com', 'member', public.zz_u(1), now() + interval '7 days', true),
  ('9b000000-0000-4000-8000-000000000001', 'u9@example.com', 'member', public.zz_u(1), now() - interval '1 day', true),
  ('9b000000-0000-4000-8000-000000000004', 'u7@example.com', 'member', public.zz_u(1), now() + interval '7 days', true),
  ('9b000000-0000-4000-8000-000000000005', 'u7@example.com', 'member', public.zz_u(1), now() + interval '7 days', true),
  ('9b000000-0000-4000-8000-000000000007', 'u8@example.com', 'member', public.zz_u(1), now() + interval '7 days', true),
  ('9b000000-0000-4000-8000-000000000008', 'u10@example.com', 'member', public.zz_u(1), now() + interval '7 days', false),
  ('9b000000-0000-4000-8000-000000000001', 'u2@example.com', 'member', public.zz_u(1), now() + interval '7 days', false);

delete from private.notifications;

-- ===== Who may call it =====

select is(
  has_function_privilege('anon', 'public.claim_my_invitations()', 'execute'),
  false,
  'anon cannot claim invitations'
);
select is(
  has_function_privilege('authenticated', 'private.join_via_invitation(private.invitations, uuid, boolean)', 'execute'),
  false,
  'the shared join function is not callable by clients'
);

select set_config('request.jwt.claims', '', true);
set local role authenticated;
select throws_ok($$select * from public.claim_my_invitations()$$, '28000', 'Authentication is required', 'a request without a signed-in user is refused');
reset role;

-- ===== The flag is set when the invitation is created =====

select public.zz_as(public.zz_u(1));
select lives_ok($$select public.create_invitation('9b000000-0000-4000-8000-000000000002', 'brandnew@example.com', 'member')$$, 'the owner invites an address with no account');
select lives_ok($$select public.create_invitation('9b000000-0000-4000-8000-000000000002', 'U5@Example.com', 'member')$$, 'the owner invites an address that already has a confirmed account');
select lives_ok($$select public.create_invitation('9b000000-0000-4000-8000-000000000002', 'u4@example.com', 'member')$$, 'the owner invites an address whose account is not confirmed');
reset role;
select is((select auto_join from private.invitations where organization_id = '9b000000-0000-4000-8000-000000000002' and email = 'brandnew@example.com'), true, 'an address with no account joins automatically');
select is((select auto_join from private.invitations where organization_id = '9b000000-0000-4000-8000-000000000002' and email = 'u5@example.com'), false, 'a confirmed account does not');
select is((select auto_join from private.invitations where organization_id = '9b000000-0000-4000-8000-000000000002' and email = 'u4@example.com'), true, 'an unconfirmed account does, because the link confirms it');

select public.zz_as(public.zz_u(5));
select is((select count(*) from public.claim_my_invitations()), 0::bigint, 'an existing account is never added without accepting');
select is((select count(*) from public.my_pending_invitations()), 1::bigint, 'it still sees the invitation to accept or ignore');
reset role;
delete from private.invitations where organization_id = '9b000000-0000-4000-8000-000000000002' and email in ('brandnew@example.com', 'u5@example.com', 'u4@example.com');

select public.zz_as(public.zz_u(2));
select is((select count(*) from public.claim_my_invitations()), 0::bigint, 'an invitation made while the account existed is not claimed automatically');
select is((select count(*) from public.my_pending_invitations()), 1::bigint, 'it waits for an explicit accept');
reset role;
select is((select count(*) from public.organization_members where user_id = public.zz_u(2)), 0::bigint, 'and the person did not join');

-- ===== A confirmed invitee joins every organization that invited them =====

select public.zz_as(public.zz_u(3));
do $$ begin
  perform set_config('test.claimed', coalesce((select string_agg(claimed_organization_name || ':' || claimed_role, ',' order by claimed_organization_name) from public.claim_my_invitations()), 'none'), true);
end $$;
select is(current_setting('test.claimed'), 'Join Org A:member,Join Org B:admin', 'signing in joins the person to both organizations with the invited roles');
select is(private.org_role('9b000000-0000-4000-8000-000000000001'), 'member', 'the invited member role applies at once');
select is(private.org_role('9b000000-0000-4000-8000-000000000002'), 'admin', 'the invited admin role applies at once');
select is((select count(*) from public.my_pending_invitations()), 0::bigint, 'nothing is left waiting');
select is((select count(*) from public.claim_my_invitations()), 0::bigint, 'claiming again joins nobody twice');

reset role;
select is(
  (select count(*) from private.invitations where email = 'u3@example.com' and status = 'accepted'),
  2::bigint,
  'both invitations are marked accepted'
);
select is(
  (select (detail ->> 'automatic')::boolean from public.organization_audit_log where organization_id = '9b000000-0000-4000-8000-000000000001' and action = 'invitation_accepted' and target_user_id = public.zz_u(3)),
  true,
  'the audit log says the join was automatic'
);
select is(
  (select actor_id from public.organization_audit_log where organization_id = '9b000000-0000-4000-8000-000000000001' and action = 'invitation_accepted' and target_user_id = public.zz_u(3)),
  public.zz_u(3),
  'and who joined'
);
select is((select count(*) from private.notifications), 0::bigint, 'joining as an admin sends no e-mail to the owner');

-- ===== Only the right invitations are touched =====

select public.zz_as(public.zz_u(4));
select is((select count(*) from public.claim_my_invitations()), 0::bigint, 'an unconfirmed address joins nothing');
select public.zz_as(public.zz_u(5));
select is((select count(*) from public.claim_my_invitations()), 0::bigint, 'a person with no invitation joins nothing');
select public.zz_as(public.zz_u(9));
select is((select count(*) from public.claim_my_invitations()), 0::bigint, 'an expired invitation and one to a deleted organization are not claimed');

reset role;
select is(
  (select count(*) from private.invitations where status = 'pending' and email in ('u4@example.com', 'u6@example.com', 'u9@example.com')),
  4::bigint,
  'those invitations stay pending, so another person cannot consume them'
);
select is(
  (select count(*) from public.organization_members where user_id in (public.zz_u(4), public.zz_u(5), public.zz_u(9))),
  0::bigint,
  'and no one became a member'
);

-- ===== A name clash blocks that organization only =====

select public.zz_as(public.zz_u(7));
do $$ begin
  perform set_config('test.claimed', coalesce((select string_agg(claimed_organization_name || ':' || claimed_role, ',' order by claimed_organization_name) from public.claim_my_invitations()), 'none'), true);
end $$;
select is(current_setting('test.claimed'), 'Fine Org:member', 'an organization with a clashing name is skipped and the other one still joins');
reset role;
select is(
  (select status from private.invitations where organization_id = '9b000000-0000-4000-8000-000000000004' and email = 'u7@example.com'),
  'pending',
  'the clashing invitation stays pending'
);
select is(
  (select count(*) from public.organization_members where organization_id = '9b000000-0000-4000-8000-000000000004' and user_id = public.zz_u(7)),
  0::bigint,
  'and the person did not join it'
);

-- ===== A required second factor comes first =====

update private.security_settings set mfa_enforced = true;

select public.zz_as(public.zz_u(8), 'aal1');
select is((select count(*) from public.claim_my_invitations()), 0::bigint, 'with MFA required, a first-factor session joins nothing');
reset role;
select is(
  (select status from private.invitations where email = 'u8@example.com'),
  'pending',
  'the invitation waits for the second factor'
);

select public.zz_as(public.zz_u(8), 'aal2');
do $$ begin
  perform set_config('test.claimed', coalesce((select string_agg(claimed_organization_name || ':' || claimed_role, ',') from public.claim_my_invitations()), 'none'), true);
end $$;
select is(current_setting('test.claimed'), 'Secure Join Org:member', 'after the second factor the person joins');

reset role;
update private.security_settings set mfa_enforced = false;

-- ===== The explicit accept still works and is not marked automatic =====

select set_config('test.manual', (select id::text from private.invitations where email = 'u10@example.com' and status = 'pending'), true);
select public.zz_as(public.zz_u(10));
select is(
  public.accept_invitation(current_setting('test.manual')::uuid),
  '9b000000-0000-4000-8000-000000000008'::uuid,
  'accepting by hand still works'
);
reset role;
select is(
  (select (detail ->> 'automatic')::boolean from public.organization_audit_log where organization_id = '9b000000-0000-4000-8000-000000000008' and action = 'invitation_accepted'),
  false,
  'and is recorded as not automatic'
);

-- ===== No e-mail for role changes =====

select public.zz_as(public.zz_u(1));
select lives_ok($$select public.change_member_role('9b000000-0000-4000-8000-000000000001', public.zz_u(3), 'admin')$$, 'the owner promotes a member');
select public.zz_as(public.zz_u(3));
select is(private.org_role('9b000000-0000-4000-8000-000000000001'), 'admin', 'the new role applies at once');
reset role;
select is((select count(*) from private.notifications), 0::bigint, 'a role change queues no e-mail');
select is(
  (select count(*) from pg_trigger where tgrelid = 'public.organization_members'::regclass and tgname = 'organization_members_notify_admin'),
  0::bigint,
  'the admin-grant trigger is gone'
);

select * from finish();

rollback;
