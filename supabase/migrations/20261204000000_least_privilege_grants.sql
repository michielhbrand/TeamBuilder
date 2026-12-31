-- Least privilege. Supabase's default privileges grant every privilege on new tables and
-- sequences to anon and authenticated, and the 20261203000000 policies only restrict rows, not
-- verbs such as TRUNCATE (which ignores row level security). This migration makes the grants
-- match the reviewed matrix exactly and stops new tables from inheriting them.
--
-- Backward compatible: the application only uses select, insert, update, and delete.

alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select, insert, update, delete
  on table public.boards, public.board_columns, public.applicants
  to authenticated;

grant select, insert on table public.applicant_notes to authenticated;

grant select on table
  public.applicant_events,
  public.applicant_fit_analyses,
  public.board_requirement_sets,
  public.hiring_monthly,
  public.hire_history,
  public.organizations,
  public.organization_members
  to authenticated;

revoke execute on function public.set_updated_at() from public, anon, authenticated;
