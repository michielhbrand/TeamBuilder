# Runbooks

Operator steps for TeamBuilder. The full text, with the reasoning behind each step, is in
[MULTI_TENANCY_PLAN.md](MULTI_TENANCY_PLAN.md) section 11; this page is the short, current list.
Do every step on staging first. Never paste a secret into chat, an issue, or a file in the repository.

## Roll out to production

Run in this order. Staging already has all of it.

1. **Owner SQL.** Run plan 11.1 in the production SQL editor. The last query must show exactly one
   `owner` per organization; the Phase 1 migration refuses to run otherwise.
2. **Secrets.** GitHub Actions has `SMTP_*`, `MAINTENANCE_SECRET`, `SUPABASE_DB_URL`,
   `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `KILO_*`, and the `VITE_*` pair (plan 11.6).
3. **Merge to `main`.** The `migrations` job waits for approval of the `production` environment. Approve
   it only after reading the migration list in the run.
4. **Vault and schedule.** Database, Extensions: enable `pg_cron` and `pg_net`. Database, Vault: add
   `maintenance_secret` (same value as `MAINTENANCE_SECRET`). Then
   `npm run ops:schedule-jobs -- --project-ref <production ref>` and paste the printed SQL.
   Check: `select * from net._http_response order by created desc limit 5;` shows status 200.
5. **Dashboard settings.** Plan section 10: sign-ups off, Site URL `https://michielhbrand.github.io/TeamBuilder/`,
   redirect URLs, password length 12 with all four classes, TOTP on.
6. **MFA.** Each owner enrols two authenticators (Account, Add an authenticator), then
   `select private.enable_mfa_enforcement();` (plan 11.8). It refuses while any owner has none.
7. **Soak.** One week on staging with two accounts in two organizations before step 3, if not done.
8. **Smoke test on the live site.** Sign in, open a board and a CV, export to Excel, invite a throwaway
   address, remove it. The browser console must show no Content Security Policy violation.

## Create a client

`npm run ops:grant-org -- --email client@example.com --note "Acme pilot"` prints SQL (add `--count 2` for more,
`--revoke` to withdraw). Paste it into the right project, then Authentication, Users, **Invite user**. The
person sets a password, enrols an authenticator, and names their organization. For an existing user, skip the
invite (plan 11.2 and 11.3).

## A user lost their authenticator

Verify the person out of band. Authentication, Users, delete the MFA factor, ask them to sign in and enrol
again. Write the reason in your incident notes. If everyone is locked out, `select
private.disable_mfa_enforcement();`, fix the cause, and enable it again (plan 11.8).

## A compromised account or admin

Remove them from the organization, then Authentication, Users, **Sign out** everywhere. Review
Organization, Recent changes. Rotate any secret that was exposed. The service-role key never reaches the
browser, so it needs rotating only if it leaked from a workflow or a local file.

## Rotate a function secret

Change the GitHub secret, re-run the deploy workflow, and for `maintenance_secret` also update the Vault
entry, otherwise the scheduled job gets 401.

## Check the scheduled maintenance

```sql
select * from cron.job_run_details order by start_time desc limit 5;
select * from net._http_response order by created desc limit 5;
select count(*) from private.notifications where sent_at is null;
select * from public.stale_accounts(50);
```

The first two should show recent runs with status 200, the third should return to 0, and the last lists the
accounts the next run would remove (never anyone with a membership, a valid invitation, a creation grant,
or an ownership transfer).

## A deleted organization or applicant

An organization stays restorable for 7 days (the owner sees a banner with Restore). After that the
maintenance run removes its stored files first and its rows second, and a failed file removal stops the
purge so the next run retries. An applicant or board deleted in the app is permanent: its CV or job spec is
removed from storage before the row, and the delete stops if that removal fails.

## Invitation e-mail lands in spam

Ask the first recipients to mark **Not spam** and add `app.teambuilder@gmail.com` to contacts. The lasting
fix is a domain you own with SPF, DKIM, and DMARC through a transactional provider; only the five `SMTP_*`
secrets change (plan 11.7a).

## Privacy notice items

State these in the privacy notice before real clients use the product:

- **CV analysis.** With explicit consent for each analysis, redacted education, work experience, and skills
  plus the job spec go to a free Kilo model. Kilo may log or train on free-tier requests. No name, e-mail,
  phone, URL, address, or other direct identifier is sent. Stored results stay in the organization's data.
- **Where data lives.** Supabase (Postgres and Storage). Applicant CVs and job specs are private files that
  members can open through links valid for 2 minutes.
- **On the user's device.** CV text recognition runs in the browser and caches page text in IndexedDB; the
  cache is cleared on sign-out and when switching organization. The Excel export contains applicant names,
  e-mail, phone, notice period, and salary expectation, and is a file the user then controls.
- **Backups.** Supabase keeps its own database backups for its retention window. Deleted data can persist in
  those backups until they expire.
- **Retention.** An organization the owner deletes is kept 7 days (grace period), then purged with its files.
  Deleting an applicant removes the row, its events, notes, analysis, and the CV file. Aggregate hiring
  history holds no personal data and is kept.
- **Accounts.** Removing a member keeps their account. Accounts that belong to nobody are deleted after 14
  days if never confirmed, or after 30 days without signing in.
- **Audit log.** Membership and ownership changes are recorded in an append-only log visible to admins.
- **E-mail.** Invitation and notice e-mails are sent through Gmail SMTP from `app.teambuilder@gmail.com`.
