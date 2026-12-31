begin;

create extension if not exists pgtap with schema extensions;

-- One organization with an owner, an admin, and a member, plus a second organization whose only
-- member is an outsider. Everything here runs against the Phase 1 role model:
--   member = read only, admin and owner = read and write, owner is unique and protected.

select plan(76);

select set_config('request.jwt.claims', '{"sub":"0a000000-0000-4000-8000-000000000001","role":"authenticated","email":"owner@example.com"}', true);

insert into auth.users (id, aud, role, email)
values
  ('0a000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'owner@example.com'),
  ('0a000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'admin@example.com'),
  ('0a000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'member@example.com'),
  ('0a000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'other@example.com'),
  ('0a000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'second-admin@example.com');

insert into public.organizations (id, name)
values
  ('0b000000-0000-4000-8000-000000000001', 'Role Org'),
  ('0b000000-0000-4000-8000-000000000002', 'Other Org');

insert into public.organization_members (organization_id, user_id, role)
values
  ('0b000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000001', 'owner'),
  ('0b000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000002', 'admin'),
  ('0b000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000003', 'member'),
  ('0b000000-0000-4000-8000-000000000002', '0a000000-0000-4000-8000-000000000004', 'owner');

insert into public.boards (id, organization_id, name, deadline)
values ('0c000000-0000-4000-8000-000000000001', '0b000000-0000-4000-8000-000000000001', 'Role Board', current_date + 30);

insert into public.board_columns (id, organization_id, board_id, name, position)
values
  ('0d000000-0000-4000-8000-000000000001', '0b000000-0000-4000-8000-000000000001', '0c000000-0000-4000-8000-000000000001', 'Applied', 0),
  ('0d000000-0000-4000-8000-000000000002', '0b000000-0000-4000-8000-000000000001', '0c000000-0000-4000-8000-000000000001', 'Interview', 1);

insert into public.applicants (id, organization_id, board_id, column_id, full_name, email, phone)
values ('0e000000-0000-4000-8000-000000000001', '0b000000-0000-4000-8000-000000000001', '0c000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-000000000001', 'Role Applicant', 'role-applicant@example.com', '0720000001');

insert into storage.objects (bucket_id, name)
values
  ('cvs', '0e000000-0000-4000-8000-000000000001/cv.pdf'),
  ('job-specs', '0c000000-0000-4000-8000-000000000001/job-spec.pdf');

-- ===== Structural invariants (as the table owner, i.e. an operator) =====

select throws_ok(
  $$insert into public.organization_members (organization_id, user_id, role) values ('0b000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000005', 'owner')$$,
  '23505', null,
  'a second owner cannot be inserted (single-owner index)'
);

select throws_ok(
  $$update public.organization_members set role = 'owner' where user_id = '0a000000-0000-4000-8000-000000000002'$$,
  '23505', null,
  'an admin cannot be promoted to a second owner'
);

select throws_ok(
  $$update public.organization_members set role = 'admin' where role = 'owner' and organization_id = '0b000000-0000-4000-8000-000000000001'$$,
  'P0001', 'The owner cannot be demoted. Transfer ownership first.',
  'the owner cannot be demoted'
);

select throws_ok(
  $$delete from public.organization_members where role = 'owner' and organization_id = '0b000000-0000-4000-8000-000000000001'$$,
  'P0001', 'The owner cannot be removed. Transfer ownership first.',
  'the owner cannot be removed'
);

select throws_ok(
  $$update public.organization_members set user_id = '0a000000-0000-4000-8000-000000000005' where user_id = '0a000000-0000-4000-8000-000000000003'$$,
  'P0001', 'A membership cannot be moved to another organization or user',
  'a membership cannot be reassigned to another user'
);

select throws_ok(
  $$insert into public.organization_members (organization_id, user_id, role) values ('0b000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000005', 'superuser')$$,
  '23514', null,
  'unknown roles are rejected'
);

select throws_ok(
  $$insert into public.organizations (name) values (' padded ')$$,
  '23514', null,
  'organization names must be trimmed'
);

select throws_ok(
  $$insert into public.organizations (name) values ('x')$$,
  '23514', null,
  'organization names must be at least two characters'
);

select throws_ok(
  $$insert into public.organizations (name) values (repeat('x', 81))$$,
  '23514', null,
  'organization names are limited to 80 characters'
);

select throws_ok(
  $$update public.organization_audit_log set action = 'tampered'$$,
  'P0001', 'The audit log is append-only',
  'audit rows cannot be edited'
);

select throws_ok(
  $$delete from public.organization_audit_log$$,
  'P0001', 'The audit log is append-only',
  'audit rows cannot be deleted'
);

select throws_ok(
  $$truncate public.organization_audit_log$$,
  'P0001', 'The audit log is append-only',
  'the audit log cannot be truncated'
);

select is(
  (select count(*) from public.organization_audit_log where organization_id = '0b000000-0000-4000-8000-000000000001' and action = 'member_added'),
  3::bigint,
  'the fixture memberships were recorded in the audit log'
);

select lives_ok(
  $$
    update public.organization_members set role = 'member' where user_id = '0a000000-0000-4000-8000-000000000002';
    update public.organization_members set role = 'admin' where user_id = '0a000000-0000-4000-8000-000000000002';
  $$,
  'an operator can change an admin role'
);

select is(
  (select count(*) from public.organization_audit_log where organization_id = '0b000000-0000-4000-8000-000000000001' and action = 'member_role_changed'),
  2::bigint,
  'role changes were recorded in the audit log'
);

-- ===== Member: read only =====

select set_config('request.jwt.claims', '{"sub":"0a000000-0000-4000-8000-000000000003","role":"authenticated","email":"member@example.com"}', true);
set local role authenticated;

select is((select count(*) from public.boards where organization_id = '0b000000-0000-4000-8000-000000000001'), 1::bigint, 'member reads boards');
select is((select count(*) from public.board_columns where organization_id = '0b000000-0000-4000-8000-000000000001'), 2::bigint, 'member reads stages');
select is((select count(*) from public.applicants where organization_id = '0b000000-0000-4000-8000-000000000001'), 1::bigint, 'member reads applicants');
select is((select count(*) from public.applicant_events where organization_id = '0b000000-0000-4000-8000-000000000001'), 1::bigint, 'member reads activity');
select is((select count(*) from storage.objects where bucket_id = 'cvs' and name like '0e000000%'), 1::bigint, 'member reads CV objects');
select is((select count(*) from storage.objects where bucket_id = 'job-specs' and name like '0c000000%'), 1::bigint, 'member reads job specs');
select is((select count(*) from public.organizations where id = '0b000000-0000-4000-8000-000000000001'), 1::bigint, 'member sees its organization');
select is((select count(*) from public.organization_audit_log), 0::bigint, 'member cannot read the audit log');
select is(private.org_role('0b000000-0000-4000-8000-000000000001'), 'member', 'member role resolves to member');
select is(private.is_org_writer('0b000000-0000-4000-8000-000000000001'), false, 'member is not a writer');

select throws_ok($$insert into public.boards (organization_id, name, deadline) values ('0b000000-0000-4000-8000-000000000001', 'Member board', current_date)$$, '42501', null, 'member cannot insert a board');
select throws_ok($$insert into public.board_columns (organization_id, board_id, name, position) values ('0b000000-0000-4000-8000-000000000001', '0c000000-0000-4000-8000-000000000001', 'Member stage', 9)$$, '42501', null, 'member cannot insert a stage');
select throws_ok($$insert into public.applicants (organization_id, board_id, column_id, full_name, email, phone) values ('0b000000-0000-4000-8000-000000000001', '0c000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-000000000001', 'Member applicant', 'm@example.com', '0729999999')$$, '42501', null, 'member cannot insert an applicant');
select throws_ok($$insert into public.applicant_notes (organization_id, board_id, applicant_id, author_name, body) values ('0b000000-0000-4000-8000-000000000001', '0c000000-0000-4000-8000-000000000001', '0e000000-0000-4000-8000-000000000001', 'Member', 'a note')$$, '42501', null, 'member cannot add a note');
select is_empty($$with changed as (update public.boards set name = 'Hacked' where id = '0c000000-0000-4000-8000-000000000001' returning 1) select * from changed$$, 'member updates no board rows');
select is_empty($$with changed as (update public.board_columns set name = 'Hacked' where id = '0d000000-0000-4000-8000-000000000001' returning 1) select * from changed$$, 'member updates no stage rows');
select is_empty($$with changed as (update public.applicants set favorite = true where id = '0e000000-0000-4000-8000-000000000001' returning 1) select * from changed$$, 'member updates no applicant rows');
select is_empty($$with removed as (delete from public.boards where id = '0c000000-0000-4000-8000-000000000001' returning 1) select * from removed$$, 'member deletes no board rows');
select is_empty($$with removed as (delete from public.applicants where id = '0e000000-0000-4000-8000-000000000001' returning 1) select * from removed$$, 'member deletes no applicant rows');
select throws_ok($$select public.create_board('0b000000-0000-4000-8000-000000000001', 'Member board', 'Engineering', current_date, 1)$$, '42501', 'You do not have permission to change this organization', 'member cannot create a board through the RPC');
select throws_ok($$select public.add_board_column('0c000000-0000-4000-8000-000000000001', 'Member stage')$$, '42501', 'You do not have permission to change this organization', 'member cannot add a stage through the RPC');
select throws_ok($$select public.delete_board_column('0d000000-0000-4000-8000-000000000002')$$, '42501', 'You do not have permission to change this organization', 'member cannot delete a stage through the RPC');
select throws_ok($$select public.reorder_board_columns('0c000000-0000-4000-8000-000000000001', array['0d000000-0000-4000-8000-000000000002', '0d000000-0000-4000-8000-000000000001']::uuid[])$$, '42501', 'You do not have permission to change this organization', 'member cannot reorder stages through the RPC');
select throws_ok($$select public.record_applicant_edit_event('0e000000-0000-4000-8000-000000000001')$$, '42501', 'You do not have permission to change this organization', 'member cannot record edit events');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('cvs', '0e000000-0000-4000-8000-000000000001/cv.pdf')$$, '42501', null, 'member cannot upload a CV');
select is_empty($$with changed as (update storage.objects set metadata = '{"x":1}'::jsonb where bucket_id = 'cvs' and name like '0e000000%' returning 1) select * from changed$$, 'member updates no CV objects');
select is(private.can_use_storage_object('job-specs', '0c000000-0000-4000-8000-000000000001/job-spec.pdf', 'delete'), false, 'member may not delete job specs (Storage API deletes are checked by this helper)');
select is(private.can_use_storage_object('cvs', '0e000000-0000-4000-8000-000000000001/cv.pdf', 'delete'), false, 'member may not delete CVs');
select is(private.can_use_storage_object('cvs', '0e000000-0000-4000-8000-000000000001/cv.pdf', 'write'), false, 'member may not write CVs');
select throws_ok($$update public.organization_members set role = 'admin' where user_id = '0a000000-0000-4000-8000-000000000003'$$, '42501', null, 'member cannot promote itself');

reset role;

select is((select name from public.boards where id = '0c000000-0000-4000-8000-000000000001'), 'Role Board', 'the board is unchanged after the member attempts');

-- ===== Admin: read and write, no membership control =====

select set_config('request.jwt.claims', '{"sub":"0a000000-0000-4000-8000-000000000002","role":"authenticated","email":"admin@example.com"}', true);
set local role authenticated;

select is(private.org_role('0b000000-0000-4000-8000-000000000001'), 'admin', 'admin role resolves to admin');
select is(private.is_org_writer('0b000000-0000-4000-8000-000000000001'), true, 'admin is a writer');
select is((select count(*) from public.organization_audit_log where organization_id = '0b000000-0000-4000-8000-000000000001'), 5::bigint, 'admin reads the audit log of its organization (3 additions and 2 role changes)');
select lives_ok($$select public.create_board('0b000000-0000-4000-8000-000000000001', 'Admin board', 'Engineering', current_date + 5, 1)$$, 'admin can create a board');
select lives_ok($$select public.add_board_column('0c000000-0000-4000-8000-000000000001', 'Offer')$$, 'admin can add a stage');
select lives_ok($$update public.boards set name = 'Admin renamed' where id = '0c000000-0000-4000-8000-000000000001'$$, 'admin can update a board');
select lives_ok($$update public.applicants set favorite = true where id = '0e000000-0000-4000-8000-000000000001'$$, 'admin can update an applicant');
select lives_ok($$insert into public.applicant_notes (organization_id, board_id, applicant_id, author_name, body) values ('0b000000-0000-4000-8000-000000000001', '0c000000-0000-4000-8000-000000000001', '0e000000-0000-4000-8000-000000000001', 'Admin', 'admin note')$$, 'admin can add a note');
select lives_ok($$select public.record_applicant_edit_event('0e000000-0000-4000-8000-000000000001')$$, 'admin can record an edit event');
select lives_ok($$select public.reorder_board_columns('0c000000-0000-4000-8000-000000000001', (select array_agg(id order by position desc) from public.board_columns where board_id = '0c000000-0000-4000-8000-000000000001'))$$, 'admin can reorder stages');
select lives_ok($$update storage.objects set metadata = '{"x":1}'::jsonb where bucket_id = 'cvs' and name like '0e000000%'$$, 'admin can update its own CV object');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('cvs', '0e000000-0000-4000-8000-000000000001/anything.pdf')$$, '42501', null, 'admin cannot upload with an unexpected file name');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('cvs', '../0e000000-0000-4000-8000-000000000001/cv.pdf')$$, '42501', null, 'admin cannot upload with a path traversal name');
select throws_ok($$update public.organization_members set role = 'admin' where user_id = '0a000000-0000-4000-8000-000000000003'$$, '42501', null, 'admin cannot change roles directly (Phase 2 adds the audited RPC)');
select throws_ok($$delete from public.organization_members where user_id = '0a000000-0000-4000-8000-000000000003'$$, '42501', null, 'admin cannot remove members directly');
select throws_ok($$update public.organizations set name = 'Renamed by admin' where id = '0b000000-0000-4000-8000-000000000001'$$, '42501', null, 'admin cannot rename the organization');
select is(private.can_use_storage_object('job-specs', '0c000000-0000-4000-8000-000000000001/job-spec.pdf', 'delete'), true, 'admin may delete job specs');
select is(private.can_use_storage_object('cvs', '0e000000-0000-4000-8000-000000000001/cv.pdf', 'write'), true, 'admin may write CVs with the strict name');
select is(private.can_use_storage_object('other-bucket', '0e000000-0000-4000-8000-000000000001/cv.pdf', 'read'), false, 'unknown buckets are denied');
select is(private.can_use_storage_object('cvs', '0e000000-0000-4000-8000-000000000001/cv.pdf', 'bogus'), false, 'unknown modes are denied');

reset role;

-- ===== Owner: same data access as an admin =====

select set_config('request.jwt.claims', '{"sub":"0a000000-0000-4000-8000-000000000001","role":"authenticated","email":"owner@example.com"}', true);
set local role authenticated;

select is(private.org_role('0b000000-0000-4000-8000-000000000001'), 'owner', 'owner role resolves to owner');
select lives_ok($$select public.create_board('0b000000-0000-4000-8000-000000000001', 'Owner board', 'Engineering', current_date + 5, 1)$$, 'owner can create a board');
select lives_ok($$delete from public.boards where name = 'Owner board'$$, 'owner can delete a board');

reset role;

-- ===== Removed members lose access immediately =====

delete from public.organization_members where user_id = '0a000000-0000-4000-8000-000000000003';

select set_config('request.jwt.claims', '{"sub":"0a000000-0000-4000-8000-000000000003","role":"authenticated","email":"member@example.com"}', true);
set local role authenticated;

select is((select count(*) from public.boards where organization_id = '0b000000-0000-4000-8000-000000000001'), 0::bigint, 'a removed member reads nothing on the next statement');
select is(private.org_role('0b000000-0000-4000-8000-000000000001'), null, 'a removed member has no role');

reset role;

-- ===== Soft-deleted organizations are invisible to everyone =====

update public.organizations
set deleted_at = now(), purge_after = now() + interval '7 days', deleted_by = '0a000000-0000-4000-8000-000000000001'
where id = '0b000000-0000-4000-8000-000000000001';

select set_config('request.jwt.claims', '{"sub":"0a000000-0000-4000-8000-000000000001","role":"authenticated","email":"owner@example.com"}', true);
set local role authenticated;

select is((select count(*) from public.boards where organization_id = '0b000000-0000-4000-8000-000000000001'), 0::bigint, 'the owner of a deleted organization reads no boards');
select is((select count(*) from public.organizations where id = '0b000000-0000-4000-8000-000000000001'), 0::bigint, 'a deleted organization disappears from its owner');
select is((select count(*) from storage.objects where bucket_id = 'cvs' and name like '0e000000%'), 0::bigint, 'a deleted organization exposes no CV objects');
select throws_ok($$select public.create_board('0b000000-0000-4000-8000-000000000001', 'After delete', 'Engineering', current_date, 1)$$, 'P0001', 'Organization not found', 'a deleted organization accepts no new boards');
select throws_ok($$insert into public.boards (organization_id, name, deadline) values ('0b000000-0000-4000-8000-000000000001', 'After delete', current_date)$$, '42501', null, 'a deleted organization accepts no direct inserts');

reset role;

select * from finish();

rollback;
