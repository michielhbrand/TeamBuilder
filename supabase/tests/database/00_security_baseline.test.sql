begin;

create extension if not exists pgtap with schema extensions;

select plan(21);

select is_empty(
  $$
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
  $$,
  'every public table has row level security enabled'
);

select is_empty(
  $$
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace,
    lateral aclexplode(c.relacl) a
    where n.nspname = 'public'
      and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and a.grantee in (0, (select oid from pg_roles where rolname = 'anon'))
  $$,
  'anon and PUBLIC hold no privileges on public tables, views, or sequences'
);

select is_empty(
  $$
    select c.relname || ' ' || a.privilege_type
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace,
    lateral aclexplode(c.relacl) a
    where n.nspname = 'public'
      and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and a.grantee = (select oid from pg_roles where rolname = 'authenticated')
      and a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')
  $$,
  'authenticated cannot truncate, reference, trigger, or maintain public tables'
);

select set_eq(
  $$
    select c.relname || ':' || a.privilege_type
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace,
    lateral aclexplode(c.relacl) a
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and a.grantee = (select oid from pg_roles where rolname = 'authenticated')
  $$,
  array[
    'applicant_events:SELECT',
    'applicant_fit_analyses:SELECT',
    'applicant_notes:INSERT',
    'organization_audit_log:SELECT',
    'applicant_notes:SELECT',
    'applicants:DELETE',
    'applicants:INSERT',
    'applicants:SELECT',
    'applicants:UPDATE',
    'board_columns:DELETE',
    'board_columns:INSERT',
    'board_columns:SELECT',
    'board_columns:UPDATE',
    'board_requirement_sets:SELECT',
    'boards:DELETE',
    'boards:INSERT',
    'boards:SELECT',
    'boards:UPDATE',
    'hire_history:SELECT',
    'hiring_monthly:SELECT',
    'organization_members:SELECT',
    'organizations:SELECT'
  ],
  'authenticated table privileges match the reviewed grant matrix exactly'
);

select is_empty(
  $$
    select p.oid::regprocedure::text
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and has_function_privilege('anon', p.oid, 'execute')
  $$,
  'anon and PUBLIC cannot execute any public function'
);

select set_eq(
  $$
    select p.oid::regprocedure::text
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and has_function_privilege('authenticated', p.oid, 'execute')
  $$,
  array[
    'accept_invitation(uuid)',
    'accept_ownership_transfer(uuid)',
    'add_board_column(uuid,text)',
    'authorize_logo_change(uuid)',
    'cancel_ownership_transfer(uuid)',
    'change_member_role(uuid,uuid,text)',
    'claim_my_invitations()',
    'create_board(uuid,text,text,date,integer)',
    'create_invitation(uuid,text,text)',
    'create_organization(text)',
    'decline_invitation(uuid)',
    'delete_board_column(uuid)',
    'delete_organization(uuid,text)',
    'leave_organization(uuid)',
    'list_audit_log(uuid,integer,bigint)',
    'list_invitations(uuid)',
    'list_members(uuid)',
    'mfa_required()',
    'my_creation_allowance()',
    'my_deleted_organizations()',
    'my_pending_invitations()',
    'my_pending_ownership_transfers()',
    'record_applicant_edit_event(uuid)',
    'record_export(uuid,integer)',
    'remove_member(uuid,uuid)',
    'rename_organization(uuid,text)',
    'reorder_board_columns(uuid,uuid[])',
    'request_ownership_transfer(uuid,uuid)',
    'restore_organization(uuid)',
    'revoke_invitation(uuid)',
    'set_organization_logo(uuid,text)'
  ],
  'functions callable by authenticated match the reviewed allowlist exactly'
);

select is_empty(
  $$
    select p.oid::regprocedure::text
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prosecdef
      and not exists (
        select 1
        from unnest(coalesce(p.proconfig, '{}'::text[])) as setting
        where setting like 'search_path=%'
      )
  $$,
  'every security definer function pins its search_path'
);

select is_empty(
  $$
    select c.relname
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p')
      and c.relname <> 'organizations'
      and not exists (
        select 1
        from pg_attribute a
        where a.attrelid = c.oid
          and a.attname = 'organization_id'
          and a.attnotnull
          and not a.attisdropped
      )
  $$,
  'every tenant table has a not null organization_id'
);

select is_empty(
  $$ select id from storage.buckets where public $$,
  'no storage bucket is public'
);

select is_empty(
  $$
    select schemaname || '.' || tablename || ': ' || policyname
    from pg_policies
    where schemaname in ('public', 'storage')
      and roles && array['anon', 'public']::name[]
  $$,
  'no row level security policy targets anon or PUBLIC'
);

select is_empty(
  $$
    select tablename || ': ' || policyname
    from pg_policies
    where schemaname in ('public', 'storage')
      and (qual = 'true' or with_check = 'true')
  $$,
  'no row level security policy is unconditionally true'
);

select is_empty(
  $$
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
  $$,
  'every public table has at least one row level security policy'
);

select is_empty(
  $$
    select pol.polrelid::regclass::text || ': ' || pol.polname
    from pg_policy pol
    join pg_class c on c.oid = pol.polrelid
    where c.relnamespace = 'public'::regnamespace
      and c.relname <> 'organizations'
      and pol.polcmd in ('r', 'a', 'w', 'd', '*')
      and coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') !~ 'private\.(is_org_(reader|writer|admin)|org_role|can_use_storage_object)|auth\.uid\(\)'
      and coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') !~ 'private\.(is_org_(reader|writer|admin)|org_role|can_use_storage_object)|auth\.uid\(\)'
  $$,
  'every tenant policy checks a private role helper, object access, or the caller'
);

select is_empty(
  $$
    select c.relname
    from pg_class c
    where c.relnamespace = 'private'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity
  $$,
  'every private table has row level security enabled'
);

select is_empty(
  $$
    select c.relname || ' ' || a.privilege_type
    from pg_class c,
    lateral aclexplode(c.relacl) a
    where c.relnamespace = 'private'::regnamespace
      and c.relkind in ('r', 'p', 'v', 'm', 'S')
      and a.grantee in (
        0,
        (select oid from pg_roles where rolname = 'anon'),
        (select oid from pg_roles where rolname = 'authenticated'),
        (select oid from pg_roles where rolname = 'service_role')
      )
  $$,
  'private tables are reachable only through the reviewed functions, never directly'
);

select is(
  (
    has_function_privilege('service_role', 'public.purge_organization(uuid)', 'execute')
    and has_function_privilege('service_role', 'public.organizations_due_for_purge()', 'execute')
    and has_function_privilege('service_role', 'public.organization_storage_paths(uuid)', 'execute')
    and has_function_privilege('service_role', 'public.stale_accounts(integer)', 'execute')
    and not has_function_privilege('authenticated', 'public.stale_accounts(integer)', 'execute')
    and not has_function_privilege('authenticated', 'public.purge_organization(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.organizations_due_for_purge()', 'execute')
    and not has_function_privilege('authenticated', 'public.organization_storage_paths(uuid)', 'execute')
  ),
  true,
  'purge and clean-up functions are callable by service_role only'
);

select is(
  has_schema_privilege('anon', 'private', 'usage'),
  false,
  'anon cannot use the private schema'
);

select is_empty(
  $$
    select p.oid::regprocedure::text
    from pg_proc p
    where p.pronamespace = 'private'::regnamespace
      and has_function_privilege('anon', p.oid, 'execute')
  $$,
  'anon and PUBLIC cannot execute any private function'
);

select set_eq(
  $$
    select p.proname::text
    from pg_proc p
    where p.pronamespace = 'private'::regnamespace
      and has_function_privilege('authenticated', p.oid, 'execute')
  $$,
  array['mfa_enforced', 'mfa_ok', 'org_role', 'is_org_reader', 'is_org_writer', 'is_org_admin', 'can_use_storage_object'],
  'private functions callable by authenticated match the reviewed allowlist exactly'
);

select is_empty(
  $$
    select p.oid::regprocedure::text
    from pg_proc p
    where p.pronamespace = 'private'::regnamespace
      and not exists (
        select 1
        from unnest(coalesce(p.proconfig, '{}'::text[])) as setting
        where setting = 'search_path=""'
      )
  $$,
  'every private function pins an empty search_path'
);

create table public.zz_default_privilege_probe (id integer);

select is(
  has_table_privilege(
    'anon',
    'public.zz_default_privilege_probe',
    'select,insert,update,delete,truncate,references,trigger'
  )
  or has_table_privilege(
    'authenticated',
    'public.zz_default_privilege_probe',
    'select,insert,update,delete,truncate,references,trigger'
  ),
  false,
  'a new public table grants nothing to anon or authenticated by default'
);

select * from finish();

rollback;
