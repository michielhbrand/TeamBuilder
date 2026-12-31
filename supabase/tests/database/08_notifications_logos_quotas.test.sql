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
       case when n = 6 then null else now() end
from generate_series(1, 6) as n;

insert into public.organizations (id, name, created_by)
values ('8b000000-0000-4000-8000-000000000001', 'Notify Org', public.zz_u(1)),
       ('8b000000-0000-4000-8000-000000000002', 'Logo Org', public.zz_u(4));

insert into public.organization_members (organization_id, user_id, role)
values ('8b000000-0000-4000-8000-000000000001', public.zz_u(1), 'owner'),
       ('8b000000-0000-4000-8000-000000000001', public.zz_u(2), 'admin'),
       ('8b000000-0000-4000-8000-000000000001', public.zz_u(3), 'member'),
       ('8b000000-0000-4000-8000-000000000002', public.zz_u(4), 'owner');

delete from private.notifications;

-- ===== Admin grants notify the owner exactly once, and name the person who granted =====

select public.zz_as(public.zz_u(2));
select lives_ok($$select public.change_member_role('8b000000-0000-4000-8000-000000000001', public.zz_u(3), 'admin')$$, 'an admin promotes a member');

reset role;
select is((select count(*) from private.notifications where kind = 'admin_granted'), 1::bigint, 'a promotion queues exactly one admin_granted notice');
select is((select actor_id from private.notifications where kind = 'admin_granted'), public.zz_u(2), 'the notice records who granted');
select is((select target_user_id from private.notifications where kind = 'admin_granted'), public.zz_u(3), 'the notice records who received the role');

select public.zz_as(public.zz_u(2));
select lives_ok($$select public.change_member_role('8b000000-0000-4000-8000-000000000001', public.zz_u(3), 'member')$$, 'demoting does not notify');
reset role;
select is((select count(*) from private.notifications where kind = 'admin_granted'), 1::bigint, 'a demotion queues no notice');

-- Accepting an admin invitation notifies about the person who invited.
insert into private.invitations (organization_id, email, role, invited_by)
values ('8b000000-0000-4000-8000-000000000001', 'u5@example.com', 'admin', public.zz_u(1));
select set_config('test.inv', (select id::text from private.invitations where email = 'u5@example.com'), true);
select public.zz_as(public.zz_u(5));
select lives_ok($$select public.accept_invitation(current_setting('test.inv')::uuid)$$, 'an invitee accepts an admin invitation');
reset role;
select is((select actor_id from private.notifications where kind = 'admin_granted' and target_user_id = public.zz_u(5)), public.zz_u(1), 'the notice names the inviter, not the person who accepted');

-- Operator changes (no JWT, as in the SQL editor) and ownership transfers stay silent here.
select set_config('request.jwt.claims', '', true);
insert into public.organization_members (organization_id, user_id, role) values ('8b000000-0000-4000-8000-000000000002', public.zz_u(2), 'admin');
select is((select count(*) from private.notifications where kind = 'admin_granted' and organization_id = '8b000000-0000-4000-8000-000000000002'), 0::bigint, 'an operator-made admin queues no notice');

-- ===== The outbox =====

select public.zz_as(public.zz_u(3));
select throws_ok($$select * from public.claim_notifications(10)$$, '42501', null, 'signed-in users cannot claim notifications');
select public.zz_as(public.zz_u(1));
select throws_ok($$select * from public.claim_notifications(10)$$, '42501', null, 'owners cannot claim notifications either');
select throws_ok($$select public.complete_notification(1, true)$$, '42501', null, 'signed-in users cannot complete notifications');
reset role;

set local role service_role;
select is((select count(*) from public.claim_notifications(10)), 2::bigint, 'the service role claims both pending notices');
select is((select count(*) from public.claim_notifications(10)), 0::bigint, 'a claimed notice is not handed out again');
reset role;

select is((select count(*) from private.notifications where attempts = 1 and claimed_at is not null), 2::bigint, 'claiming counts an attempt');

update private.notifications set claimed_at = now() - interval '11 minutes' where kind = 'admin_granted' and target_user_id = public.zz_u(3);

set local role service_role;
select is((select count(*) from public.claim_notifications(10)), 1::bigint, 'a claim older than ten minutes is retried');
reset role;

select lives_ok($$select public.complete_notification((select id from private.notifications where target_user_id = public.zz_u(3) and kind = 'admin_granted'), true)$$, 'a delivered notice is marked sent');
select isnt((select sent_at from private.notifications where target_user_id = public.zz_u(3) and kind = 'admin_granted'), null::timestamptz, 'sent_at is set');
select lives_ok($$select public.complete_notification((select id from private.notifications where target_user_id = public.zz_u(5) and kind = 'admin_granted'), false, repeat('x', 500))$$, 'a failed delivery records the error');
select is((select length(last_error) from private.notifications where target_user_id = public.zz_u(5) and kind = 'admin_granted'), 300, 'long errors are truncated');

update private.notifications set claimed_at = now() - interval '11 minutes' where target_user_id = public.zz_u(5) and kind = 'admin_granted';
set local role service_role;
select is((select notification_kind from public.claim_notifications(10)), 'admin_granted', 'a failed notice is retried');
select is((select count(*) from public.claim_notifications(10)), 0::bigint, 'and then waits again');
reset role;

update private.notifications set attempts = 5, claimed_at = now() - interval '1 day', sent_at = null where target_user_id = public.zz_u(5) and kind = 'admin_granted';
set local role service_role;
select is((select count(*) from public.claim_notifications(10)), 0::bigint, 'a notice that failed five times is given up on');
reset role;

-- ===== Lookup shape =====

insert into private.notifications (kind, organization_id, actor_id, target_user_id)
values ('admin_granted', '8b000000-0000-4000-8000-000000000001', public.zz_u(2), public.zz_u(3));
set local role service_role;
select is((select notification_kind || ':' || organization_name || ':' || actor_email || ':' || target_email || ':' || owner_email from public.claim_notifications(10)), 'admin_granted:Notify Org:u2@example.com:u3@example.com:u1@example.com', 'a claim carries the organization name and the e-mail addresses it needs');
reset role;

-- ===== Deletion reminders on day 3 and day 6 =====

update public.organizations set deleted_at = now() - interval '2 days', purge_after = now() + interval '5 days' where id = '8b000000-0000-4000-8000-000000000002';
delete from private.notifications;

set local role service_role;
select is(public.queue_deletion_reminders(), 0, 'no reminder before day 3');
reset role;
update public.organizations set deleted_at = now() - interval '3 days', purge_after = now() + interval '4 days' where id = '8b000000-0000-4000-8000-000000000002';
set local role service_role;
select is(public.queue_deletion_reminders(), 1, 'one reminder on day 3');
select is(public.queue_deletion_reminders(), 0, 'and it is not repeated');
reset role;
update public.organizations set deleted_at = now() - interval '6 days', purge_after = now() + interval '1 day' where id = '8b000000-0000-4000-8000-000000000002';
set local role service_role;
select is(public.queue_deletion_reminders(), 1, 'one more on day 6');
select is(public.queue_deletion_reminders(), 0, 'and it is not repeated either');
reset role;

select is((select count(*) from private.notifications where kind = 'organization_deletion_reminder' and target_user_id = public.zz_u(4)), 2::bigint, 'the owner got both reminders');
update public.organizations set deleted_at = null, purge_after = null where id = '8b000000-0000-4000-8000-000000000002';
set local role service_role;
select is(public.queue_deletion_reminders(), 0, 'a restored organization gets no reminder');
reset role;

-- An organization already past its grace period is the purge job's business, not a reminder's.
delete from private.deletion_reminders where organization_id = '8b000000-0000-4000-8000-000000000002';
update public.organizations set deleted_at = now() - interval '9 days', purge_after = now() - interval '2 days' where id = '8b000000-0000-4000-8000-000000000002';
set local role service_role;
select is(public.queue_deletion_reminders(), 0, 'an organization past its grace period gets no reminder');
reset role;
update public.organizations set deleted_at = null, purge_after = null where id = '8b000000-0000-4000-8000-000000000002';
select public.zz_as(public.zz_u(4));
select throws_ok($$select public.queue_deletion_reminders()$$, '42501', null, 'signed-in users cannot queue reminders');
reset role;

-- ===== Account state and quota =====

set local role service_role;
select is(public.account_state('U1@Example.com'), 'confirmed', 'a confirmed account is reported, whatever the letter case');
select is(public.account_state('u6@example.com'), 'unconfirmed', 'an unconfirmed account is reported');
select is(public.account_state('nobody@example.com'), 'none', 'an unknown address is reported');
select is(public.account_state(null), 'none', 'a missing address is reported as none');
reset role;
select public.zz_as(public.zz_u(1));
select throws_ok($$select public.account_state('u1@example.com')$$, '42501', null, 'signed-in users cannot look up accounts');
reset role;

set local role service_role;
select lives_ok($q$ do $i$ begin for i in 1..60 loop perform public.consume_fit_quota('8b000000-0000-4000-8000-000000000001', public.zz_u(1)); end loop; end $i$ $q$, 'sixty analyses an hour are allowed per person');
select throws_ok($$select public.consume_fit_quota('8b000000-0000-4000-8000-000000000001', public.zz_u(1))$$, 'PT429', 'Too many requests. Try again later.', 'the sixty-first is refused');
select lives_ok($$select public.consume_fit_quota('8b000000-0000-4000-8000-000000000001', public.zz_u(2))$$, 'another person is not affected');
select lives_ok($q$ do $i$ begin for i in 1..200 loop perform public.consume_fit_quota('8b000000-0000-4000-8000-000000000002', public.zz_u(100 + (i - 1) / 50)); end loop; end $i$ $q$, 'an organization may run two hundred analyses a day across its people');
select throws_ok($$select public.consume_fit_quota('8b000000-0000-4000-8000-000000000002', public.zz_u(200))$$, 'PT429', 'Too many requests. Try again later.', 'the two hundred and first of the day is refused, even for a person who has used nothing');
reset role;
select public.zz_as(public.zz_u(1));
select throws_ok($$select public.consume_fit_quota('8b000000-0000-4000-8000-000000000001', public.zz_u(1))$$, '42501', null, 'signed-in users cannot spend the quota of others');
reset role;

-- ===== Logos =====

select is((select public from storage.buckets where id = 'org-logos'), false, 'the logo bucket is private');
select is((select allowed_mime_types from storage.buckets where id = 'org-logos'), array['image/svg+xml'], 'the logo bucket accepts SVG only');
select is((select file_size_limit from storage.buckets where id = 'org-logos'), 102400::bigint, 'logos are limited to 100 KB');

insert into storage.objects (bucket_id, name) values ('org-logos', '8b000000-0000-4000-8000-000000000002/logo.svg');

select public.zz_as(public.zz_u(3));
select is((select count(*) from storage.objects where bucket_id = 'org-logos'), 0::bigint, 'a member of another organization cannot list its logo');
select public.zz_as(public.zz_u(2));
select throws_ok($$insert into storage.objects (bucket_id, name) values ('org-logos', '8b000000-0000-4000-8000-000000000001/logo.svg')$$, '42501', null, 'an admin cannot upload a logo directly');

select public.zz_as(public.zz_u(4));
select is((select count(*) from storage.objects where bucket_id = 'org-logos'), 1::bigint, 'the owner can read the logo');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('org-logos', '8b000000-0000-4000-8000-000000000002/other.svg')$$, '42501', null, 'not even the owner uploads logos directly');
select is_empty($$with changed as (update storage.objects set metadata = '{"x":1}'::jsonb where bucket_id = 'org-logos' returning 1) select * from changed$$, 'not even the owner edits logo objects directly');
select is(private.can_use_storage_object('org-logos', '8b000000-0000-4000-8000-000000000002/logo.svg', 'delete'), false, 'not even the owner may delete logo objects directly');
select is(private.can_use_storage_object('org-logos', '8b000000-0000-4000-8000-000000000002/logo.svg', 'write'), false, 'nor write them');
select lives_ok($$select public.authorize_logo_change('8b000000-0000-4000-8000-000000000002')$$, 'the owner is authorized to change the logo');
select lives_ok($$select public.set_organization_logo('8b000000-0000-4000-8000-000000000002', '8b000000-0000-4000-8000-000000000002/logo.svg')$$, 'the owner records the logo path');
select throws_ok($$select public.set_organization_logo('8b000000-0000-4000-8000-000000000002', '8b000000-0000-4000-8000-000000000001/logo.svg')$$, '22023', 'Invalid logo path', 'a logo path must belong to the organization');
select throws_ok($$select public.set_organization_logo('8b000000-0000-4000-8000-000000000002', '../logo.svg')$$, '22023', 'Invalid logo path', 'path traversal is refused');
select lives_ok($$select public.set_organization_logo('8b000000-0000-4000-8000-000000000002', null)$$, 'the owner can remove the logo');
select lives_ok($$select public.set_organization_logo('8b000000-0000-4000-8000-000000000002', '8b000000-0000-4000-8000-000000000002/logo.svg')$$, 'and set it again');

select public.zz_as(public.zz_u(3));
select throws_ok($$select public.authorize_logo_change('8b000000-0000-4000-8000-000000000002')$$, 'P0001', 'Organization not found', 'an outsider cannot authorize a logo change');
select throws_ok($$select public.set_organization_logo('8b000000-0000-4000-8000-000000000002', null)$$, 'P0001', 'Organization not found', 'an outsider cannot change a logo');
select public.zz_as(public.zz_u(2));
select throws_ok($$select public.set_organization_logo('8b000000-0000-4000-8000-000000000002', null)$$, '42501', 'Only the owner can do this', 'an admin of the organization cannot change its logo');
select public.zz_as(public.zz_u(1));
select throws_ok($$select public.authorize_logo_change('8b000000-0000-4000-8000-000000000002')$$, 'P0001', 'Organization not found', 'the owner of a different organization cannot authorize a change here');

reset role;
update public.organization_members set role = 'admin' where organization_id = '8b000000-0000-4000-8000-000000000001' and user_id = public.zz_u(2);
select public.zz_as(public.zz_u(2));
select throws_ok($$select public.authorize_logo_change('8b000000-0000-4000-8000-000000000001')$$, '42501', 'Only the owner can do this', 'an admin cannot authorize a logo change');
select throws_ok($$select public.set_organization_logo('8b000000-0000-4000-8000-000000000001', null)$$, '42501', 'Only the owner can do this', 'an admin cannot change a logo');
select throws_ok($$update public.organizations set logo_path = '8b000000-0000-4000-8000-000000000001/logo.svg' where id = '8b000000-0000-4000-8000-000000000001'$$, '42501', null, 'a logo path cannot be written directly');
reset role;

select throws_ok($$update public.organizations set logo_path = 'somewhere/else.svg' where id = '8b000000-0000-4000-8000-000000000001'$$, '23514', null, 'even an operator cannot set a path outside the organization folder');
select is((select count(*) from public.organization_audit_log where organization_id = '8b000000-0000-4000-8000-000000000002' and action in ('organization_logo_changed', 'organization_logo_removed')), 3::bigint, 'logo changes are audited');

-- The purge lists the logo as well.
update public.organizations set deleted_at = now() - interval '8 days', purge_after = now() - interval '1 day' where id = '8b000000-0000-4000-8000-000000000002';
set local role service_role;
select is((select count(*) from public.organization_storage_paths('8b000000-0000-4000-8000-000000000002') where storage_bucket = 'org-logos'), 1::bigint, 'the purge removes the logo object too');
select is((select count(*) from public.organization_storage_paths('8b000000-0000-4000-8000-000000000002')), 1::bigint, 'an organization without applicants or boards lists only its logo');
reset role;

select * from finish();

rollback;
