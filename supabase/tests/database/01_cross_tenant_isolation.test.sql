begin;

create extension if not exists pgtap with schema extensions;

-- Fixtures: two organizations, one member in each, one outsider, one applicant per organization.
-- Counts always filter on the fixture organization ids so existing local data cannot change results.
-- Phase 1 extends this suite with the owner/admin/member role matrix.

select plan(82);

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","email":"user-a@example.com"}', true);

insert into auth.users (id, aud, role, email)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'user-a@example.com'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'user-b@example.com'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'outsider@example.com');

insert into public.organizations (id, name)
values
  ('11111111-1111-4111-8111-111111111111', 'Org A'),
  ('22222222-2222-4222-8222-222222222222', 'Org B');

insert into public.organization_members (organization_id, user_id, role)
values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin');

insert into public.boards (id, organization_id, name, deadline)
values
  ('a1000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Board A', current_date + 30),
  ('b1000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'Board B', current_date + 30);

insert into public.board_columns (id, organization_id, board_id, name, position)
values
  ('a2000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'Applied', 0),
  ('b2000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'b1000000-0000-4000-8000-000000000001', 'Applied', 0);

insert into public.applicants (id, organization_id, board_id, column_id, full_name, email, phone)
values
  ('a3000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 'Applicant A', 'applicant-a@example.com', '0710000001'),
  ('b3000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'Applicant B', 'applicant-b@example.com', '0710000002');

insert into public.applicant_notes (organization_id, board_id, applicant_id, author_id, author_name, body)
values
  ('11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'User A', 'note a'),
  ('22222222-2222-4222-8222-222222222222', 'b1000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'User B', 'note b');

insert into public.applicant_fit_analyses (
  organization_id, board_id, applicant_id, cv_fingerprint, job_spec_fingerprint,
  profile_fingerprint, model, prompt_version, result, created_by
)
values
  ('11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'cv-a', 'spec-a', 'profile-a', 'model', 'v1', '{}'::jsonb, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('22222222-2222-4222-8222-222222222222', 'b1000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001', 'cv-b', 'spec-b', 'profile-b', 'model', 'v1', '{}'::jsonb, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

insert into public.board_requirement_sets (organization_id, board_id, job_spec_fingerprint, requirements)
values
  ('11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'spec-a', '{}'::jsonb),
  ('22222222-2222-4222-8222-222222222222', 'b1000000-0000-4000-8000-000000000001', 'spec-b', '{}'::jsonb);

insert into public.hire_history (organization_id, applicant_id, department, hired_on, days_to_hire)
values
  ('11111111-1111-4111-8111-111111111111', 'a4000000-0000-4000-8000-000000000001', 'Engineering', current_date, 5),
  ('22222222-2222-4222-8222-222222222222', 'b4000000-0000-4000-8000-000000000001', 'Engineering', current_date, 5);

insert into storage.objects (bucket_id, name)
values
  ('cvs', 'a3000000-0000-4000-8000-000000000001/cv.pdf'),
  ('cvs', 'b3000000-0000-4000-8000-000000000001/cv.pdf'),
  ('job-specs', 'a1000000-0000-4000-8000-000000000001/job-spec.pdf'),
  ('job-specs', 'b1000000-0000-4000-8000-000000000001/job-spec.pdf');

select is(
  (select count(*) from public.applicant_events where organization_id in ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')),
  2::bigint,
  'fixture: the applicant trigger wrote one created event per organization'
);

select is(
  (select count(*) from public.hiring_monthly where organization_id in ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')),
  2::bigint,
  'fixture: the history trigger wrote one monthly row per organization'
);

-- ===== User A (member of Org A only): reads =====

do $$ begin perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true); end $$;
set local role authenticated;

select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.boards), array[1, 0]::bigint[], 'A reads own boards and no Org B boards');
select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.board_columns), array[1, 0]::bigint[], 'A reads own board columns and no Org B board columns');
select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.applicants), array[1, 0]::bigint[], 'A reads own applicants and no Org B applicants');
select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.applicant_events), array[1, 0]::bigint[], 'A reads own applicant events and no Org B events');
select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.applicant_notes), array[1, 0]::bigint[], 'A reads own notes and no Org B notes');
select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.applicant_fit_analyses), array[1, 0]::bigint[], 'A reads own fit analyses and no Org B fit analyses');
select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.board_requirement_sets), array[1, 0]::bigint[], 'A reads own requirement sets and none from Org B');
select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.hiring_monthly), array[1, 0]::bigint[], 'A reads own monthly history and none from Org B');
select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.hire_history), array[1, 0]::bigint[], 'A reads own hire history and none from Org B');
select is((select array[count(*) filter (where id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where id = '22222222-2222-4222-8222-222222222222')] from public.organizations), array[1, 0]::bigint[], 'A reads own organization and not Org B');
select is((select array[count(*) filter (where organization_id = '11111111-1111-4111-8111-111111111111'), count(*) filter (where organization_id = '22222222-2222-4222-8222-222222222222')] from public.organization_members), array[1, 0]::bigint[], 'A reads own membership and no Org B memberships');

select is((select array[count(*) filter (where bucket_id = 'cvs' and name like 'a3000000%'), count(*) filter (where bucket_id = 'cvs' and name like 'b3000000%')] from storage.objects), array[1, 0]::bigint[], 'A lists own CV objects and not Org B CV objects');
select is((select array[count(*) filter (where bucket_id = 'job-specs' and name like 'a1000000%'), count(*) filter (where bucket_id = 'job-specs' and name like 'b1000000%')] from storage.objects), array[1, 0]::bigint[], 'A lists own job specs and not Org B job specs');

select is(private.is_org_reader('11111111-1111-4111-8111-111111111111'), true, 'is_org_reader is true for own organization');
select is(private.is_org_reader('22222222-2222-4222-8222-222222222222'), false, 'is_org_reader is false for another organization');
select is(private.is_org_writer('22222222-2222-4222-8222-222222222222'), false, 'is_org_writer is false for another organization');
select is(private.can_use_storage_object('cvs', 'a3000000-0000-4000-8000-000000000001/cv.pdf', 'read'), true, 'storage helper allows reading an own applicant CV');
select is(private.can_use_storage_object('cvs', 'b3000000-0000-4000-8000-000000000001/cv.pdf', 'read'), false, 'storage helper denies reading an Org B applicant CV');
select is(private.can_use_storage_object('job-specs', 'b1000000-0000-4000-8000-000000000001/job-spec.pdf', 'read'), false, 'storage helper denies reading an Org B job spec');

-- ===== User A: direct writes against Org B =====

select throws_ok($$insert into public.boards (organization_id, name, deadline) values ('22222222-2222-4222-8222-222222222222', 'Injected', current_date)$$, '42501', null, 'A cannot insert a board into Org B');
select throws_ok($$insert into public.board_columns (organization_id, board_id, name, position) values ('22222222-2222-4222-8222-222222222222', 'b1000000-0000-4000-8000-000000000001', 'Injected', 5)$$, '42501', null, 'A cannot insert a stage into an Org B board');
select throws_ok($$insert into public.applicants (organization_id, board_id, column_id, full_name, email, phone) values ('22222222-2222-4222-8222-222222222222', 'b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'Injected', 'x@example.com', '0719999999')$$, '42501', null, 'A cannot insert an applicant into Org B');
select throws_ok($$insert into public.applicants (organization_id, board_id, column_id, full_name, email, phone) values ('11111111-1111-4111-8111-111111111111', 'b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'Smuggled', 'y@example.com', '0718888888')$$, '23503', null, 'A cannot attach an Org A applicant to an Org B board (composite foreign key)');
select throws_ok($$insert into public.applicant_notes (organization_id, board_id, applicant_id, author_name, body) values ('22222222-2222-4222-8222-222222222222', 'b1000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001', 'User A', 'injected')$$, '42501', null, 'A cannot write a note on an Org B applicant');
select throws_ok($$insert into public.applicant_notes (organization_id, board_id, applicant_id, author_id, author_name, body) values ('11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'User B', 'spoofed author')$$, '42501', null, 'A cannot write a note as another author');

select is_empty($$with changed as (update public.boards set name = 'Hacked' where id = 'b1000000-0000-4000-8000-000000000001' returning 1) select * from changed$$, 'A updates no Org B board rows');
select is_empty($$with changed as (update public.board_columns set name = 'Hacked' where id = 'b2000000-0000-4000-8000-000000000001' returning 1) select * from changed$$, 'A updates no Org B stage rows');
select is_empty($$with changed as (update public.applicants set full_name = 'Hacked' where id = 'b3000000-0000-4000-8000-000000000001' returning 1) select * from changed$$, 'A updates no Org B applicant rows');
select is_empty($$with removed as (delete from public.boards where id = 'b1000000-0000-4000-8000-000000000001' returning 1) select * from removed$$, 'A deletes no Org B board rows');
select is_empty($$with removed as (delete from public.board_columns where id = 'b2000000-0000-4000-8000-000000000001' returning 1) select * from removed$$, 'A deletes no Org B stage rows');
select is_empty($$with removed as (delete from public.applicants where id = 'b3000000-0000-4000-8000-000000000001' returning 1) select * from removed$$, 'A deletes no Org B applicant rows');

select throws_ok($$update public.boards set organization_id = '22222222-2222-4222-8222-222222222222' where id = 'a1000000-0000-4000-8000-000000000001'$$, 'P0001', 'The organization cannot be changed', 'A cannot move its own board to Org B');
select throws_ok($$update public.applicants set organization_id = '22222222-2222-4222-8222-222222222222' where id = 'a3000000-0000-4000-8000-000000000001'$$, 'P0001', 'The organization cannot be changed', 'A cannot move its own applicant to Org B');
select throws_ok($$update public.applicants set board_id = 'b1000000-0000-4000-8000-000000000001', column_id = 'b2000000-0000-4000-8000-000000000001' where id = 'a3000000-0000-4000-8000-000000000001'$$, '23503', null, 'A cannot re-parent its own applicant to an Org B board');

select throws_ok($$insert into public.organizations (name) values ('Rogue')$$, '42501', null, 'A cannot create an organization');
select throws_ok($$update public.organizations set name = 'Renamed' where id = '11111111-1111-4111-8111-111111111111'$$, '42501', null, 'A cannot rename its own organization');
select throws_ok($$insert into public.organization_members (organization_id, user_id, role) values ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner')$$, '42501', null, 'A cannot add itself to Org B');
select throws_ok($$update public.organization_members set role = 'owner' where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$, '42501', null, 'A cannot change its own role');
select throws_ok($$delete from public.organization_members where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$, '42501', null, 'A cannot delete its own membership');
select throws_ok($$insert into public.applicant_events (organization_id, board_id, applicant_id, actor_name, action, message) values ('11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'A', 'edited', 'forged')$$, '42501', null, 'A cannot forge audit events');
select throws_ok($$insert into public.applicant_fit_analyses (organization_id, board_id, applicant_id, cv_fingerprint, job_spec_fingerprint, profile_fingerprint, model, prompt_version, result) values ('11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'x', 'x', 'x', 'm', 'v', '{}'::jsonb)$$, '42501', null, 'A cannot write fit analyses directly');
select throws_ok($$insert into public.board_requirement_sets (organization_id, board_id, job_spec_fingerprint, requirements) values ('11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'x', '{}'::jsonb)$$, '42501', null, 'A cannot write requirement sets directly');
select throws_ok($$insert into public.hiring_monthly (organization_id, month, department) values ('11111111-1111-4111-8111-111111111111', date_trunc('month', current_date)::date, 'Sales')$$, '42501', null, 'A cannot write monthly history');
select throws_ok($$delete from public.hire_history where organization_id = '11111111-1111-4111-8111-111111111111'$$, '42501', null, 'A cannot delete hire history');
select throws_ok($$truncate public.applicants cascade$$, '42501', null, 'A cannot truncate tenant tables');

-- ===== User A: RPCs and storage against Org B =====

select throws_ok($$select public.create_board('22222222-2222-4222-8222-222222222222', 'Injected', 'Engineering', current_date, 1)$$, 'P0001', 'Organization not found', 'create_board refuses another organization');
select throws_ok($$select public.add_board_column('b1000000-0000-4000-8000-000000000001', 'Injected')$$, 'P0001', 'Board not found', 'add_board_column refuses an Org B board');
select throws_ok($$select public.delete_board_column('b2000000-0000-4000-8000-000000000001')$$, 'P0001', 'Board column not found', 'delete_board_column refuses an Org B stage');
select throws_ok($$select public.reorder_board_columns('b1000000-0000-4000-8000-000000000001', array['b2000000-0000-4000-8000-000000000001']::uuid[])$$, 'P0001', 'Column list does not match board', 'reorder_board_columns refuses an Org B board');
select throws_ok($$select public.record_applicant_edit_event('b3000000-0000-4000-8000-000000000001')$$, 'P0001', 'Applicant not found', 'record_applicant_edit_event refuses an Org B applicant');
select throws_ok($$select public.bump_hiring_month('22222222-2222-4222-8222-222222222222', current_date, 'Engineering', 1, 1, 1)$$, '42501', null, 'bump_hiring_month is not callable by signed-in users');
select throws_ok($$select public.record_hiring_history()$$, '42501', null, 'trigger functions are not callable by signed-in users');

select throws_ok($$insert into storage.objects (bucket_id, name) values ('cvs', 'b3000000-0000-4000-8000-000000000001/cv.pdf')$$, '42501', null, 'A cannot upload a CV for an Org B applicant');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('cvs', 'f3000000-0000-4000-8000-000000000001/cv.pdf')$$, '42501', null, 'A cannot upload a CV for an applicant that does not exist');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('job-specs', 'b1000000-0000-4000-8000-000000000001/job-spec.pdf')$$, '42501', null, 'A cannot upload a job spec for an Org B board');
select is_empty($$with changed as (update storage.objects set name = name || '.x' where bucket_id = 'cvs' and name like 'b3000000%' returning 1) select * from changed$$, 'A updates no Org B CV objects');

-- ===== Positive controls: A can work inside Org A =====

select lives_ok($$select public.create_board('11111111-1111-4111-8111-111111111111', 'Created by A', 'Engineering', current_date + 10, 1)$$, 'control: A can create a board in its own organization');
select lives_ok($$insert into public.applicant_notes (organization_id, board_id, applicant_id, author_name, body) values ('11111111-1111-4111-8111-111111111111', 'a1000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'User A', 'second note')$$, 'control: A can add a note in its own organization');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('cvs', 'a3000000-0000-4000-8000-000000000001/other.pdf')$$, '42501', null, 'A cannot upload an unexpected file name for its own applicant');
select lives_ok($$update storage.objects set metadata = '{"checked": true}'::jsonb where bucket_id = 'cvs' and name = 'a3000000-0000-4000-8000-000000000001/cv.pdf'$$, 'control: A can update the CV object of its own applicant');
select lives_ok($$update public.boards set name = 'Renamed by A' where id = 'a1000000-0000-4000-8000-000000000001'$$, 'control: A can update its own board (the updated_at trigger still fires)');
select lives_ok($$update public.applicants set favorite = true, step_entered_at = now() where id = 'a3000000-0000-4000-8000-000000000001'$$, 'control: A can update its own applicant (history and event triggers still fire)');

reset role;

select is((select name from public.boards where id = 'b1000000-0000-4000-8000-000000000001'), 'Board B', 'Org B board name is unchanged');
select is((select full_name from public.applicants where id = 'b3000000-0000-4000-8000-000000000001'), 'Applicant B', 'Org B applicant is unchanged');
select is((select count(*) from public.boards where organization_id = '22222222-2222-4222-8222-222222222222'), 1::bigint, 'Org B still has exactly its original board');
select is((select organization_id from public.applicants where id = 'a3000000-0000-4000-8000-000000000001'), '11111111-1111-4111-8111-111111111111'::uuid, 'Org A applicant stayed in Org A');

-- ===== User B reads nothing of Org A =====

do $$ begin perform set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}', true); end $$;
set local role authenticated;

select is(
  (select count(*) from (
    select organization_id from public.boards
    union all select organization_id from public.board_columns
    union all select organization_id from public.applicants
    union all select organization_id from public.applicant_events
    union all select organization_id from public.applicant_notes
    union all select organization_id from public.applicant_fit_analyses
    union all select organization_id from public.board_requirement_sets
    union all select organization_id from public.hiring_monthly
    union all select organization_id from public.hire_history
    union all select organization_id from public.organization_members
    union all select id from public.organizations
  ) as everything where organization_id = '11111111-1111-4111-8111-111111111111'),
  0::bigint,
  'B reads no Org A rows in any tenant table'
);
select is((select count(*) from storage.objects where bucket_id in ('cvs', 'job-specs') and (name like 'a3000000%' or name like 'a1000000%')), 0::bigint, 'B lists no Org A storage objects');
select is((select count(*) from public.boards where organization_id = '22222222-2222-4222-8222-222222222222'), 1::bigint, 'control: B reads its own board');

reset role;

-- ===== Signed-in user without any membership =====

do $$ begin perform set_config('request.jwt.claims', '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated"}', true); end $$;
set local role authenticated;

select is(
  (select count(*) from (
    select organization_id from public.boards
    union all select organization_id from public.applicants
    union all select organization_id from public.applicant_events
    union all select organization_id from public.applicant_notes
    union all select organization_id from public.applicant_fit_analyses
    union all select organization_id from public.hire_history
    union all select organization_id from public.organization_members
    union all select id from public.organizations
  ) as everything where organization_id in ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')),
  0::bigint,
  'a user without a membership reads no tenant rows'
);
select is((select count(*) from storage.objects where bucket_id in ('cvs', 'job-specs')), 0::bigint, 'a user without a membership lists no storage objects');
select throws_ok($$insert into public.boards (organization_id, name, deadline) values ('11111111-1111-4111-8111-111111111111', 'Injected', current_date)$$, '42501', null, 'a user without a membership cannot insert a board');
select throws_ok($$select public.create_board('11111111-1111-4111-8111-111111111111', 'Injected', 'Engineering', current_date, 1)$$, 'P0001', 'Organization not found', 'a user without a membership cannot call create_board');

reset role;

-- ===== Anonymous =====

set local role anon;

select throws_ok($$select count(*) from public.boards$$, '42501', null, 'anon cannot read boards');
select throws_ok($$select count(*) from public.organizations$$, '42501', null, 'anon cannot read organizations');
select throws_ok($$select count(*) from public.applicants$$, '42501', null, 'anon cannot read applicants');
select throws_ok($$insert into public.boards (organization_id, name, deadline) values ('11111111-1111-4111-8111-111111111111', 'Injected', current_date)$$, '42501', null, 'anon cannot insert boards');
select throws_ok($$select public.create_board('11111111-1111-4111-8111-111111111111', 'Injected', 'Engineering', current_date, 1)$$, '42501', null, 'anon cannot call create_board');
select throws_ok($$select private.is_org_reader('11111111-1111-4111-8111-111111111111')$$, '42501', null, 'anon cannot call the private helpers');
select is((select count(*) from storage.objects where bucket_id in ('cvs', 'job-specs')), 0::bigint, 'anon lists no storage objects');

reset role;

select * from finish();

rollback;
