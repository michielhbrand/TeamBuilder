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
select public.zz_u(n), 'authenticated', 'authenticated', 'u' || n || '@example.com', now()
from generate_series(1, 6) as n;

-- Doomed Org: u1 owner, u2 admin, u3 member, with a board, an applicant, a CV object and history.
insert into public.organizations (id, name, created_by)
values ('4b000000-0000-4000-8000-000000000001', 'Doomed Org', public.zz_u(1)),
       ('4b000000-0000-4000-8000-000000000002', 'Safe Org', public.zz_u(6));

select set_config('request.jwt.claims', jsonb_build_object('sub', public.zz_u(1), 'role', 'authenticated', 'email', 'u1@example.com')::text, true);

insert into public.organization_members (organization_id, user_id, role)
values ('4b000000-0000-4000-8000-000000000001', public.zz_u(1), 'owner'),
       ('4b000000-0000-4000-8000-000000000001', public.zz_u(2), 'admin'),
       ('4b000000-0000-4000-8000-000000000001', public.zz_u(3), 'member'),
       ('4b000000-0000-4000-8000-000000000002', public.zz_u(6), 'owner');

insert into public.boards (id, organization_id, name, deadline, job_spec_path, job_spec_name)
values ('4c000000-0000-4000-8000-000000000001', '4b000000-0000-4000-8000-000000000001', 'Doomed Board', current_date + 10, '4c000000-0000-4000-8000-000000000001/job-spec.pdf', 'spec.pdf'),
       ('4c000000-0000-4000-8000-000000000002', '4b000000-0000-4000-8000-000000000002', 'Safe Board', current_date + 10, null, null);

insert into public.board_columns (id, organization_id, board_id, name, position)
values ('4d000000-0000-4000-8000-000000000001', '4b000000-0000-4000-8000-000000000001', '4c000000-0000-4000-8000-000000000001', 'Applied', 0),
       ('4d000000-0000-4000-8000-000000000002', '4b000000-0000-4000-8000-000000000002', '4c000000-0000-4000-8000-000000000002', 'Applied', 0);

insert into public.applicants (id, organization_id, board_id, column_id, full_name, email, phone, cv_path, cv_name)
values ('4e000000-0000-4000-8000-000000000001', '4b000000-0000-4000-8000-000000000001', '4c000000-0000-4000-8000-000000000001', '4d000000-0000-4000-8000-000000000001', 'Doomed Applicant', 'doomed@example.com', '0731000001', '4e000000-0000-4000-8000-000000000001/cv.pdf', 'cv.pdf'),
       ('4e000000-0000-4000-8000-000000000002', '4b000000-0000-4000-8000-000000000002', '4c000000-0000-4000-8000-000000000002', '4d000000-0000-4000-8000-000000000002', 'Safe Applicant', 'safe@example.com', '0731000002', null, null);

select is((select count(*) from public.hiring_monthly where organization_id = '4b000000-0000-4000-8000-000000000001'), 1::bigint, 'fixture: the doomed organization has history');

insert into private.invitations (organization_id, email, role, invited_by)
values ('4b000000-0000-4000-8000-000000000001', 'pending@example.com', 'member', public.zz_u(1));
insert into private.ownership_transfers (organization_id, from_user, to_user)
values ('4b000000-0000-4000-8000-000000000001', public.zz_u(1), public.zz_u(2));

-- ===== Deleting =====

select public.zz_as(public.zz_u(2));
select throws_ok($$select public.delete_organization('4b000000-0000-4000-8000-000000000001', 'Doomed Org')$$, '42501', 'Only the owner can do this', 'an admin cannot delete the organization');
select public.zz_as(public.zz_u(4));
select throws_ok($$select public.delete_organization('4b000000-0000-4000-8000-000000000001', 'Doomed Org')$$, 'P0001', 'Organization not found', 'an outsider cannot delete the organization');

select public.zz_as(public.zz_u(1));
select throws_ok($$select public.delete_organization('4b000000-0000-4000-8000-000000000001', 'Wrong Name')$$, '22023', 'Type the exact organization name to confirm', 'the owner must type the organization name');
select throws_ok($$select public.delete_organization('4b000000-0000-4000-8000-000000000001', null)$$, '22023', 'Type the exact organization name to confirm', 'a missing confirmation is refused');
select is((select count(*) from public.organizations where id = '4b000000-0000-4000-8000-000000000001' and deleted_at is null), 1::bigint, 'refused deletions change nothing');

select isnt(public.delete_organization('4b000000-0000-4000-8000-000000000001', '  doomed   org '), null::timestamptz, 'the owner deletes the organization (confirmation ignores case and spacing)');

select is(private.org_role('4b000000-0000-4000-8000-000000000001'), null, 'a deleted organization grants no role, not even to the owner');
select is((select count(*) from public.boards where organization_id = '4b000000-0000-4000-8000-000000000001'), 0::bigint, 'a deleted organization exposes no data');
select is((select count(*) from public.my_deleted_organizations()), 1::bigint, 'the owner sees the organization in the restore list');
select is((select organization_name from public.my_deleted_organizations()), 'Doomed Org', 'the restore list shows the name');

select public.zz_as(public.zz_u(2));
select is((select count(*) from public.my_deleted_organizations()), 0::bigint, 'an admin does not see the restore list');
select throws_ok($$select public.restore_organization('4b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Organization not found', 'an admin cannot restore the organization');
select throws_ok($$select public.change_member_role('4b000000-0000-4000-8000-000000000001', public.zz_u(3), 'admin')$$, 'P0001', 'Organization not found', 'a deleted organization accepts no member changes');

reset role;
select is((select deleted_by from public.organizations where id = '4b000000-0000-4000-8000-000000000001'), public.zz_u(1), 'the deleting user is recorded');
select is((select purge_after - deleted_at from public.organizations where id = '4b000000-0000-4000-8000-000000000001'), interval '7 days', 'the grace period is seven days');
select is((select count(*) from private.invitations where organization_id = '4b000000-0000-4000-8000-000000000001' and status = 'pending'), 0::bigint, 'pending invitations are revoked on deletion');
select is((select count(*) from private.ownership_transfers where organization_id = '4b000000-0000-4000-8000-000000000001'), 0::bigint, 'pending transfers are cancelled on deletion');
select is((select count(*) from private.notifications where kind = 'organization_deletion_scheduled' and organization_id = '4b000000-0000-4000-8000-000000000001'), 1::bigint, 'the owner is notified');

-- ===== Restoring =====

select public.zz_as(public.zz_u(1));
select lives_ok($$select public.restore_organization('4b000000-0000-4000-8000-000000000001')$$, 'the owner can restore within the grace period');
select is(private.org_role('4b000000-0000-4000-8000-000000000001'), 'owner', 'the owner has the role back');
select is((select count(*) from public.boards where organization_id = '4b000000-0000-4000-8000-000000000001'), 1::bigint, 'the data is back');
select throws_ok($$select public.restore_organization('4b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Organization not found', 'a live organization cannot be restored');

select isnt(public.delete_organization('4b000000-0000-4000-8000-000000000001', 'Doomed Org'), null::timestamptz, 'the owner deletes again');

reset role;
update public.organizations set purge_after = now() - interval '1 minute', deleted_at = now() - interval '7 days' where id = '4b000000-0000-4000-8000-000000000001';

select public.zz_as(public.zz_u(1));
select is((select count(*) from public.my_deleted_organizations()), 0::bigint, 'an organization past its grace period cannot be restored');
select throws_ok($$select public.restore_organization('4b000000-0000-4000-8000-000000000001')$$, 'P0001', 'Organization not found', 'restore is refused after the grace period');

-- ===== Purge is for the service role only =====

select throws_ok($$select * from public.organizations_due_for_purge()$$, '42501', null, 'signed-in users cannot list organizations due for purge');
select throws_ok($$select public.purge_organization('4b000000-0000-4000-8000-000000000001')$$, '42501', null, 'signed-in users cannot purge');
select throws_ok($$select * from public.organization_storage_paths('4b000000-0000-4000-8000-000000000001')$$, '42501', null, 'signed-in users cannot list storage paths for a purge');

reset role;
set local role service_role;

select is((select array_agg(due_organization_id) from public.organizations_due_for_purge()), array['4b000000-0000-4000-8000-000000000001']::uuid[], 'only the expired organization is due');
select is((select count(*) from public.organization_storage_paths('4b000000-0000-4000-8000-000000000001')), 3::bigint, 'the purge lists the CV, the job spec, and the logo');
select is((select storage_bucket || ':' || storage_path from public.organization_storage_paths('4b000000-0000-4000-8000-000000000001') where storage_bucket = 'cvs'), 'cvs:4e000000-0000-4000-8000-000000000001/cv.pdf', 'the CV path is listed');
select throws_ok($$select * from public.organization_storage_paths('4b000000-0000-4000-8000-000000000002')$$, 'P0001', 'Organization is not due for purge', 'storage paths are only listed for organizations that are due');
select throws_ok($$select public.purge_organization('4b000000-0000-4000-8000-000000000002')$$, 'P0001', 'Organization is not due for purge', 'a live organization cannot be purged');

select lives_ok($$select public.purge_organization('4b000000-0000-4000-8000-000000000001')$$, 'the service role purges the expired organization');

reset role;
select is((select count(*) from public.organizations where id = '4b000000-0000-4000-8000-000000000001'), 0::bigint, 'the organization is gone');
select is((select count(*) from public.organization_members where organization_id = '4b000000-0000-4000-8000-000000000001'), 0::bigint, 'its memberships are gone');
select is((select count(*) from public.boards where organization_id = '4b000000-0000-4000-8000-000000000001'), 0::bigint, 'its boards are gone');
select is((select count(*) from public.applicants where organization_id = '4b000000-0000-4000-8000-000000000001'), 0::bigint, 'its applicants are gone');
select is((select count(*) from public.applicant_events where organization_id = '4b000000-0000-4000-8000-000000000001'), 0::bigint, 'its activity is gone');
select is((select count(*) from public.hiring_monthly where organization_id = '4b000000-0000-4000-8000-000000000001'), 0::bigint, 'its history is gone');
select is((select count(*) from private.invitations where organization_id = '4b000000-0000-4000-8000-000000000001'), 0::bigint, 'its invitations are gone');
select is((select count(*) from public.organization_audit_log where organization_id = '4b000000-0000-4000-8000-000000000001' and action = 'organization_purged'), 1::bigint, 'the audit log keeps a purge tombstone');
select cmp_ok((select count(*) from public.organization_audit_log where organization_id = '4b000000-0000-4000-8000-000000000001'), '>', 3::bigint, 'the audit history is kept after the purge');
select is((select count(*) from public.boards where organization_id = '4b000000-0000-4000-8000-000000000002'), 1::bigint, 'other organizations are untouched');
select is((select count(*) from public.applicants where organization_id = '4b000000-0000-4000-8000-000000000002'), 1::bigint, 'other organizations keep their applicants');
select is(current_setting('teambuilder.allow_owner_change', true), '', 'the owner override does not stay switched on after a purge');

-- ===== Export audit and audit log reading =====

select public.zz_as(public.zz_u(6));
select lives_ok($$select public.record_export('4b000000-0000-4000-8000-000000000002', 12)$$, 'an owner can record an export');
select lives_ok($$select public.record_export('4b000000-0000-4000-8000-000000000002', -5)$$, 'a negative row count is clamped');
select is((select entry_detail ->> 'rows' from public.list_audit_log('4b000000-0000-4000-8000-000000000002') where entry_action = 'export_created' order by entry_id desc limit 1), '0', 'the clamped row count is stored');
select is((select count(*) from public.list_audit_log('4b000000-0000-4000-8000-000000000002') where entry_action = 'export_created'), 2::bigint, 'exports are audited');
select is((select entry_actor_email from public.list_audit_log('4b000000-0000-4000-8000-000000000002') where entry_action = 'export_created' limit 1), 'u6@example.com', 'the audit log shows who exported');
select is((select count(*) from public.list_audit_log('4b000000-0000-4000-8000-000000000002', 1)), 1::bigint, 'the audit log page size is respected');

reset role;
insert into public.organization_members (organization_id, user_id, role) values ('4b000000-0000-4000-8000-000000000002', public.zz_u(5), 'member');
select public.zz_as(public.zz_u(5));
select throws_ok($$select public.record_export('4b000000-0000-4000-8000-000000000002', 1)$$, '42501', 'You do not have permission to change this organization', 'a member cannot record an export');
select throws_ok($$select * from public.list_audit_log('4b000000-0000-4000-8000-000000000002')$$, '42501', 'You do not have permission to change this organization', 'a member cannot read the audit log through the function');

select public.zz_as(public.zz_u(4));
select throws_ok($$select * from public.list_audit_log('4b000000-0000-4000-8000-000000000002')$$, 'P0001', 'Organization not found', 'an outsider cannot read the audit log');

select * from finish();

rollback;
