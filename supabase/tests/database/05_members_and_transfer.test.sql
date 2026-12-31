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

insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data)
select public.zz_u(n), 'authenticated', 'authenticated', 'u' || n || '@example.com', now(),
       jsonb_build_object('full_name', 'User ' || n)
from generate_series(1, 8) as n;

-- Member Org: u1 owner, u2 admin, u3 member, u4 admin, u5 member. Other Org: u6 owner.
insert into public.organizations (id, name, created_by)
values
  ('3b000000-0000-4000-8000-000000000001', 'Member Org', public.zz_u(1)),
  ('3b000000-0000-4000-8000-000000000002', 'Other Org', public.zz_u(6)),
  ('3b000000-0000-4000-8000-000000000003', 'Taken Name', public.zz_u(1));

insert into public.organization_members (organization_id, user_id, role)
values
  ('3b000000-0000-4000-8000-000000000001', public.zz_u(1), 'owner'),
  ('3b000000-0000-4000-8000-000000000001', public.zz_u(2), 'admin'),
  ('3b000000-0000-4000-8000-000000000001', public.zz_u(3), 'member'),
  ('3b000000-0000-4000-8000-000000000001', public.zz_u(4), 'admin'),
  ('3b000000-0000-4000-8000-000000000001', public.zz_u(5), 'member'),
  ('3b000000-0000-4000-8000-000000000002', public.zz_u(6), 'owner'),
  ('3b000000-0000-4000-8000-000000000003', public.zz_u(1), 'owner');

-- ===== Listing members =====

select public.zz_as(public.zz_u(3));
select is((select count(*) from public.list_members('3b000000-0000-4000-8000-000000000001')), 5::bigint, 'a member sees the member list');
select is((select count(*) from public.list_members('3b000000-0000-4000-8000-000000000001') where member_email is not null), 0::bigint, 'a member sees no e-mail addresses');
select is((select member_name from public.list_members('3b000000-0000-4000-8000-000000000001') where member_role = 'owner'), 'User 1', 'a member sees names');
select is((select array_agg(member_role order by joined_at, member_user_id) from public.list_members('3b000000-0000-4000-8000-000000000001'))[1], 'owner', 'the owner is listed first');

select public.zz_as(public.zz_u(2));
select is((select count(*) from public.list_members('3b000000-0000-4000-8000-000000000001') where member_email is not null), 5::bigint, 'an admin sees e-mail addresses');

select public.zz_as(public.zz_u(7));
select throws_ok($$select * from public.list_members('3b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Organization not found', 'an outsider cannot list members');

-- ===== Changing roles =====

select public.zz_as(public.zz_u(3));
select throws_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(5), 'admin')$$, '42501', 'You do not have permission to change this organization', 'a member cannot change roles');

select public.zz_as(public.zz_u(7));
select throws_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(5), 'admin')$$, 'P0001', 'Organization not found', 'an outsider cannot change roles');

select public.zz_as(public.zz_u(2));
select throws_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(2), 'member')$$, '42501', 'You cannot change your own role', 'nobody changes their own role');
select throws_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(1), 'member')$$, '42501', 'The owner role changes only by transferring ownership', 'an admin cannot touch the owner');
select throws_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(5), 'owner')$$, '22023', 'Choose admin or member', 'a role change can never create an owner');
select throws_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(5), null)$$, '22023', 'Choose admin or member', 'a role change needs a role');
select throws_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(6), 'admin')$$, 'P0001', 'Member not found', 'a person from another organization is not found');

select lives_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(5), 'admin')$$, 'an admin can promote a member to admin');
select is(private.org_role('3b000000-0000-4000-8000-000000000001'), 'admin', 'the acting admin keeps its role');
select lives_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(5), 'admin')$$, 'repeating the same change is harmless');
select lives_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(5), 'member')$$, 'an admin can demote another admin to member');
select lives_ok($$select public.change_member_role('3b000000-0000-4000-8000-000000000001', public.zz_u(4), 'member')$$, 'an admin can demote another admin');

reset role;
select is((select role from public.organization_members where organization_id = '3b000000-0000-4000-8000-000000000001' and user_id = public.zz_u(4)), 'member', 'the demotion was applied');
select is((select count(*) from private.notifications where kind = 'admin_granted' and target_user_id = public.zz_u(5)), 1::bigint, 'an admin grant queues a notification once');
select is((select count(*) from public.organization_audit_log where organization_id = '3b000000-0000-4000-8000-000000000001' and action = 'member_role_changed'), 3::bigint, 'every real role change is audited (the repeated change is a no-op)');

-- ===== Removing and leaving =====

select public.zz_as(public.zz_u(3));
select throws_ok($$select public.remove_member('3b000000-0000-4000-8000-000000000001', public.zz_u(5))$$, '42501', 'You do not have permission to change this organization', 'a member cannot remove anyone');

select public.zz_as(public.zz_u(2));
select throws_ok($$select public.remove_member('3b000000-0000-4000-8000-000000000001', public.zz_u(2))$$, '42501', 'Use leave to remove yourself', 'remove cannot be used on yourself');
select throws_ok($$select public.remove_member('3b000000-0000-4000-8000-000000000001', public.zz_u(1))$$, '42501', 'The owner cannot be removed', 'the owner cannot be removed');
select throws_ok($$select public.remove_member('3b000000-0000-4000-8000-000000000001', public.zz_u(6))$$, 'P0001', 'Member not found', 'a person from another organization is not found');
select lives_ok($$select public.remove_member('3b000000-0000-4000-8000-000000000001', public.zz_u(5))$$, 'an admin can remove a member');

select public.zz_as(public.zz_u(5));
select is(private.org_role('3b000000-0000-4000-8000-000000000001'), null, 'a removed member has no role');
select is((select count(*) from public.organizations where id = '3b000000-0000-4000-8000-000000000001'), 0::bigint, 'a removed member no longer sees the organization');

select public.zz_as(public.zz_u(1));
select throws_ok($$select public.leave_organization('3b000000-0000-4000-8000-000000000001')$$, '42501', 'The owner cannot leave. Transfer ownership or delete the organization.', 'the owner cannot leave');
select public.zz_as(public.zz_u(7));
select throws_ok($$select public.leave_organization('3b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Organization not found', 'an outsider cannot leave');
select public.zz_as(public.zz_u(4));
select lives_ok($$select public.leave_organization('3b000000-0000-4000-8000-000000000001')$$, 'a member can leave');
select is(private.org_role('3b000000-0000-4000-8000-000000000001'), null, 'a member who left has no role');

reset role;
select is((select count(*) from public.organization_audit_log where organization_id = '3b000000-0000-4000-8000-000000000001' and action = 'member_removed'), 2::bigint, 'removing and leaving are audited');

-- ===== Renaming =====

select public.zz_as(public.zz_u(2));
select throws_ok($$select public.rename_organization('3b000000-0000-4000-8000-000000000001', 'Admin Rename')$$, '42501', 'Only the owner can do this', 'an admin cannot rename the organization');
select public.zz_as(public.zz_u(7));
select throws_ok($$select public.rename_organization('3b000000-0000-4000-8000-000000000001', 'Outsider Rename')$$, 'P0001', 'Organization not found', 'an outsider cannot rename the organization');

select public.zz_as(public.zz_u(1));
select throws_ok($$select public.rename_organization('3b000000-0000-4000-8000-000000000001', 'x')$$, '22023', 'The organization name must be 2 to 80 characters', 'the owner cannot use a too short name');
select throws_ok($$select public.rename_organization('3b000000-0000-4000-8000-000000000001', 'Supabase')$$, '22023', 'This organization name is not available', 'the owner cannot use a reserved name');
select throws_ok($$select public.rename_organization('3b000000-0000-4000-8000-000000000001', 'taken   NAME')$$, '23505', 'You already belong to an organization with this name', 'the owner cannot take a name of another organization they belong to');
select lives_ok($$select public.rename_organization('3b000000-0000-4000-8000-000000000001', '  Renamed   Org ')$$, 'the owner can rename the organization');
select lives_ok($$select public.rename_organization('3b000000-0000-4000-8000-000000000001', 'Renamed Org')$$, 'renaming to the same name is harmless');

select public.zz_as(public.zz_u(6));
select lives_ok($$select public.rename_organization('3b000000-0000-4000-8000-000000000002', 'Renamed Org')$$, 'another owner may use the same name, because the check never looks at other people''s organizations');

reset role;
select is((select name from public.organizations where id = '3b000000-0000-4000-8000-000000000001'), 'Renamed Org', 'the new name is trimmed and collapsed');
select is((select count(*) from public.organization_audit_log where organization_id = '3b000000-0000-4000-8000-000000000001' and action = 'organization_renamed'), 1::bigint, 'the rename is audited once');

-- ===== Ownership transfer =====
-- Member Org now: u1 owner, u2 admin, u3 member. Re-add u4 as admin and u5 as member.

insert into public.organization_members (organization_id, user_id, role)
values ('3b000000-0000-4000-8000-000000000001', public.zz_u(4), 'admin'),
       ('3b000000-0000-4000-8000-000000000001', public.zz_u(5), 'member');

select public.zz_as(public.zz_u(2));
select throws_ok($$select public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(4))$$, '42501', 'Only the owner can do this', 'an admin cannot start a transfer');
select public.zz_as(public.zz_u(7));
select throws_ok($$select public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(4))$$, 'P0001', 'Organization not found', 'an outsider cannot start a transfer');

select public.zz_as(public.zz_u(1));
select throws_ok($$select public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(3))$$, '22023', 'Ownership can only be transferred to an admin of this organization', 'ownership cannot go to a member');
select throws_ok($$select public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(1))$$, '22023', 'Ownership can only be transferred to an admin of this organization', 'ownership cannot go to yourself');
select throws_ok($$select public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(7))$$, '22023', 'Ownership can only be transferred to an admin of this organization', 'ownership cannot go to an outsider');
select isnt(public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(2)), null::timestamptz, 'the owner can request a transfer to an admin');

select public.zz_as(public.zz_u(2));
select is((select count(*) from public.my_pending_ownership_transfers()), 1::bigint, 'the target sees the pending transfer');
select is((select from_email from public.my_pending_ownership_transfers()), 'u1@example.com', 'the target sees who asked');

select public.zz_as(public.zz_u(4));
select is((select count(*) from public.my_pending_ownership_transfers()), 0::bigint, 'other admins see no pending transfer');
select throws_ok($$select public.accept_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Ownership transfer not found', 'only the chosen admin can accept');
select public.zz_as(public.zz_u(3));
select throws_ok($$select public.cancel_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Ownership transfer not found', 'a bystander cannot cancel a transfer');

select public.zz_as(public.zz_u(1));
select isnt(public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(4)), null::timestamptz, 'a new request replaces the earlier one');

reset role;
select is((select to_user from private.ownership_transfers where organization_id = '3b000000-0000-4000-8000-000000000001'), public.zz_u(4), 'there is only ever one pending transfer');
select public.zz_as(public.zz_u(2));
select throws_ok($$select public.accept_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Ownership transfer not found', 'a replaced transfer cannot be accepted by the earlier target');

select public.zz_as(public.zz_u(1));
select lives_ok($$select public.cancel_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, 'the owner can cancel a transfer');
select public.zz_as(public.zz_u(4));
select throws_ok($$select public.accept_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Ownership transfer not found', 'a cancelled transfer cannot be accepted');

select public.zz_as(public.zz_u(1));
select isnt(public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(4)), null::timestamptz, 'the owner requests again');
select public.zz_as(public.zz_u(4));
select lives_ok($$select public.cancel_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, 'the target can decline a transfer');

select public.zz_as(public.zz_u(1));
select isnt(public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(4)), null::timestamptz, 'the owner requests once more');

reset role;
update private.ownership_transfers set expires_at = now() - interval '1 minute' where organization_id = '3b000000-0000-4000-8000-000000000001';
select public.zz_as(public.zz_u(4));
select is((select count(*) from public.my_pending_ownership_transfers()), 0::bigint, 'an expired transfer is hidden');
select throws_ok($$select public.accept_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Ownership transfer not found', 'an expired transfer cannot be accepted');

select public.zz_as(public.zz_u(1));
select isnt(public.request_ownership_transfer('3b000000-0000-4000-8000-000000000001', public.zz_u(4)), null::timestamptz, 'the owner requests a fresh transfer');

reset role;
update public.organization_members set role = 'member' where organization_id = '3b000000-0000-4000-8000-000000000001' and user_id = public.zz_u(4);
select public.zz_as(public.zz_u(4));
select is((select count(*) from public.my_pending_ownership_transfers()), 0::bigint, 'a target who is no longer an admin sees no transfer');
select throws_ok($$select public.accept_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, '22023', 'Ownership transfer is no longer valid', 'a target who is no longer an admin cannot accept, and nothing changes');

reset role;
select is((select role from public.organization_members where organization_id = '3b000000-0000-4000-8000-000000000001' and user_id = public.zz_u(1)), 'owner', 'a failed acceptance leaves the owner in place');
update public.organization_members set role = 'admin' where organization_id = '3b000000-0000-4000-8000-000000000001' and user_id = public.zz_u(4);

select public.zz_as(public.zz_u(4));
select lives_ok($$select public.accept_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, 'the chosen admin accepts the transfer');
select is(private.org_role('3b000000-0000-4000-8000-000000000001'), 'owner', 'the target is now the owner');

select public.zz_as(public.zz_u(1));
select is(private.org_role('3b000000-0000-4000-8000-000000000001'), 'admin', 'the previous owner is now an admin');
select throws_ok($$select public.rename_organization('3b000000-0000-4000-8000-000000000001', 'Old Owner Rename')$$, '42501', 'Only the owner can do this', 'the previous owner can no longer rename');
select throws_ok($$select public.accept_ownership_transfer('3b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Ownership transfer not found', 'a transfer cannot be accepted twice');

reset role;
select is((select count(*) from public.organization_members where organization_id = '3b000000-0000-4000-8000-000000000001' and role = 'owner'), 1::bigint, 'there is still exactly one owner');
select is((select count(*) from private.ownership_transfers where organization_id = '3b000000-0000-4000-8000-000000000001'), 0::bigint, 'the transfer is consumed');
select is((select count(*) from public.organization_audit_log where organization_id = '3b000000-0000-4000-8000-000000000001' and action = 'ownership_transferred'), 1::bigint, 'the transfer is audited');
select is((select count(*) from private.notifications where kind = 'ownership_transferred' and target_user_id = public.zz_u(1)), 1::bigint, 'the previous owner is notified');
select is(current_setting('teambuilder.allow_owner_change', true), '', 'the owner override does not stay switched on');

select throws_ok(
  $$update public.organization_members set role = 'member' where organization_id = '3b000000-0000-4000-8000-000000000001' and role = 'owner'$$,
  'P0001', 'The owner cannot be demoted. Transfer ownership first.',
  'the guard is active again after a transfer'
);

select * from finish();

rollback;
