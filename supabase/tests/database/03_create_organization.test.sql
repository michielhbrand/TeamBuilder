begin;

create extension if not exists pgtap with schema extensions;

select * from no_plan();

create function public.zz_u(n integer) returns uuid language sql immutable as
$$ select ('1a000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

create function public.zz_org(p_key text) returns uuid language sql stable as
$$ select current_setting('test.org_' || p_key)::uuid $$;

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

grant execute on function public.zz_u(integer), public.zz_org(text), public.zz_as(uuid, text, integer)
  to authenticated, anon;

insert into auth.users (id, aud, role, email, email_confirmed_at)
select public.zz_u(n), 'authenticated', 'authenticated', 'u' || n || '@example.com',
       case when n = 9 then null else now() end
from generate_series(1, 9) as n;

insert into private.creation_grants (email, remaining, note)
values ('u1@example.com', 1, 'test'), ('u7@example.com', 50, 'test'), ('u9@example.com', 1, 'test');

-- ===== Who may create an organization =====

set local role anon;
select throws_ok($$select public.create_organization('Anon Org')$$, '42501', null, 'anon cannot create an organization');
reset role;

select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.create_organization('No Subject')$$, '28000', 'Authentication is required', 'a token without a subject cannot create an organization');

select public.zz_as(public.zz_u(4));
select is(public.my_creation_allowance(), 0, 'a user without a grant has no allowance');
select throws_ok($$select public.create_organization('Not Granted')$$, '42501', 'You are not allowed to create an organization', 'a user without a grant cannot create an organization');

select public.zz_as(public.zz_u(9));
select is(public.my_creation_allowance(), 0, 'a grant is ignored until the e-mail address is confirmed');
select throws_ok($$select public.create_organization('Unconfirmed')$$, '42501', 'You are not allowed to create an organization', 'an unconfirmed user cannot create an organization');

-- ===== Names =====

select public.zz_as(public.zz_u(1));
select is(public.my_creation_allowance(), 1, 'a granted user sees its allowance');
select throws_ok($$select public.create_organization('TeamBuilder')$$, '22023', 'This organization name is not available', 'reserved names are refused');
select throws_ok($$select public.create_organization('  teamBUILDER ')$$, '22023', 'This organization name is not available', 'reserved names are refused after normalising');
select throws_ok($$select public.create_organization('x')$$, '22023', 'The organization name must be 2 to 80 characters', 'one character names are refused');
select throws_ok($$select public.create_organization(repeat('x', 81))$$, '22023', 'The organization name must be 2 to 80 characters', 'names over 80 characters are refused');
select throws_ok($$select public.create_organization('Bad' || chr(7) || 'Name')$$, '22023', 'The organization name must be 2 to 80 characters', 'control characters are refused');
select is(public.my_creation_allowance(), 1, 'refused attempts do not consume the grant');

-- ===== Creating =====

do $$ begin perform set_config('test.org_a', public.create_organization('Acme   Corp')::text, true); end $$;

select is((select name from public.organizations where id = public.zz_org('a')), 'Acme Corp', 'the name is trimmed and whitespace is collapsed');
select is(private.org_role(public.zz_org('a')), 'owner', 'the creator becomes the owner');
select is(public.my_creation_allowance(), 0, 'creating consumes the grant');
select throws_ok($$select public.create_organization('Another One')$$, '42501', 'You are not allowed to create an organization', 'a used grant cannot be reused');

reset role;
select is((select created_by from public.organizations where id = public.zz_org('a')), public.zz_u(1), 'created_by records the creator');
select is((select count(*) from public.organization_audit_log where organization_id = public.zz_org('a') and action = 'organization_created'), 1::bigint, 'creation is audited');
select is((select count(*) from public.organization_members where organization_id = public.zz_org('a')), 1::bigint, 'the new organization has exactly one member');

-- ===== The same person cannot hold two organizations with one normalized name =====

update private.creation_grants set remaining = 2 where email = 'u1@example.com';
select public.zz_as(public.zz_u(1));
select throws_ok($$select public.create_organization('acme corp')$$, '23505', 'You already belong to an organization with this name', 'a duplicate name is refused for the same person');
select throws_ok($$select public.create_organization('ACMÉ Corp')$$, '23505', 'You already belong to an organization with this name', 'the duplicate check ignores case and accents');

reset role;
select public.zz_as(public.zz_u(7));
select lives_ok($q$ do $i$ begin perform public.create_organization('Acme Corp'); end $i$ $q$, 'a different person may use the same name');
select throws_ok($$select public.create_organization('Acme Corp')$$, '23505', 'You already belong to an organization with this name', 'but not twice');

reset role;
update public.organizations set deleted_at = now(), purge_after = now() + interval '7 days' where name = 'Acme Corp' and created_by = public.zz_u(7);
select public.zz_as(public.zz_u(7));
select lives_ok($$select public.create_organization('Acme Corp')$$, 'a soft-deleted organization does not count');

-- ===== Rate limit =====

reset role;
select public.zz_as(public.zz_u(7));
select lives_ok($q$ do $i$ begin for i in 1..2 loop perform public.create_organization('Rate Org ' || i); end loop; end $i$ $q$, 'creation continues up to the hourly limit (user 7 has used four of five)');
select lives_ok($$select public.create_organization('Rate Org 3')$$, 'the fifth creation of the hour is still allowed');
select throws_ok($$select public.create_organization('Rate Org 4')$$, 'PT429', 'Too many requests. Try again later.', 'the sixth creation of the hour is refused');

select * from finish();

rollback;
