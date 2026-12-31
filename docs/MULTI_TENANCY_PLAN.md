# Multi-tenancy and organization management plan

Status: draft v3 (all open questions answered, section 12). Nothing in this document is implemented yet. It describes the target
design, the decisions behind it, the roadmap, and the manual Supabase steps the operator
must perform (the implementing agent has no Supabase CLI or dashboard access).

When a phase ships, move its facts into `docs/ARCHITECTURE.md` and `AGENTS.md`, record the
decision in `docs/DECISIONS.md`, and tick the phase here.

## 1. Goals

1. A client is invited by the operator, sets a password, enrolls MFA, and creates their
   organization. They become its `owner`.
2. Owners and admins manage members: invite by email (admin or member), change roles, remove.
3. One person (one email, one auth account) can belong to many organizations.
4. Members are strictly read-only. This is enforced by the database, not only by the UI.
5. Organization data is isolated between tenants and provably so (automated tests).
6. Owners can rename the organization, change its SVG logo, transfer ownership, and delete the
   organization with a grace period, after which all its data is purged.

Non-goals for now: billing, member limits (a future dynamic limit per subscription), SSO,
domain restrictions on invites, self-service client sign-up.

## 2. Decisions and where I push back

| #   | Your decision                                            | Assessment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Roles `owner`, `admin`, `member`; creator is owner       | Accepted. Exactly one owner per organization (database-enforced). Owner can transfer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| D2  | Members strictly read-only, export for admins only       | **Partly cosmetic.** Members can read every row through the API, and the export is client-side formatting of data already loaded. A hidden button does not stop a member exporting. See D2 below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| D3  | One owner in prod and staging                            | Accepted. Needs a manual pre-step (section 11.1) because today every user is an owner and the single-owner index would otherwise fail. The migration refuses to run until that step is done.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| D4  | Admins can invite admins and members                     | **Risky.** A compromised admin can mint permanent admin accounts. Accepted with mitigations: MFA (aal2) on all admin actions, step-up for admin grants, audit log (every grant and join), rate limits. **Changed:** there is no longer an e-mail to the owner on an admin grant (operator decision: a change takes effect at once and is recorded, not announced). The owner finds it in Recent changes.                                                                                                                                                                                                                                                                          |
| D5  | Operator script for org creation grants                  | Accepted, but the script only **prints validated SQL** that you paste into the Supabase SQL editor. No service-role key or database password is stored on your PC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| D6  | Gmail SMTP                                               | Accepted for the pilot with the dedicated account `app.teambuilder@gmail.com` (R1). Replace with a provider on your own domain when you have one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| D7  | MFA mandatory for every role (Q5)                        | Accepted and enforced in the database (RLS requires `aal2` for every role), not only in the router. Supabase TOTP has **no recovery codes**: see D7.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| D8  | Acceptance of invitations                                | **Changed twice.** Signing in with the invited address, once it is confirmed and any required second factor is done, joins the person to every organization that invited them: no review step, for new and existing accounts alike. (First version: only new addresses joined; a removed person who was invited again kept their account, so they still got a review page.) Ignoring an invitation declines it: it expires after 7 days, and a person can leave any organization. The Invitations page is only a fallback, for example for an organization skipped because its name clashes with one the person is already in. Ownership transfers still need an explicit accept. |
| D9  | Members may leave; owner deletes org with a grace period | Accepted. 7 days grace. Purge must delete storage files through the Storage API, and backups keep data until they age out (a POPIA note, section 9).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| D10 | Name and SVG logo; owner only                            | **SVG is an XSS vector.** Accepted only with server-side sanitization and rendering through `<img>` exclusively. See D10.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| D11 | No invite limits                                         | **Disagree.** Without limits, an admin can use our sender as a spam relay. Add per-org and per-user rate caps (not member-count limits).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### D2: what "read-only" can and cannot guarantee

- **Enforced by the database:** every insert, update, and delete on tenant tables, storage, notes,
  RPCs, and the fit-analysis Edge Function requires a writer role (`owner` or `admin`).
- **Not enforceable:** preventing a member from copying data they are allowed to read. Contact
  details, salary expectations, and CVs are readable by members.
- **Decision needed (Q4):** (a) keep the export button admin-only as a UI policy and record export
  events with a `record_export` RPC for the audit trail (recommended now), or (b) hide
  sensitive columns from members using views or column-level grants (a larger change that I
  recommend only if members will be low-trust, for example external interviewers).

### D6: Gmail SMTP

- Sender: the dedicated account `app.teambuilder@gmail.com`, created for this purpose (R1). Your
  personal mailbox is no longer exposed, which was the main risk.
- Needs 2-Step Verification on that account and an **app password**. An app password opens the
  whole mailbox over IMAP and cannot be scoped, so it lives only in the Supabase dashboard and
  GitHub secrets, never in chat or the repository. Because the account only sends app mail, a leak
  exposes nothing else of yours.
- Remaining limits: about 500 recipients a day, no SPF/DKIM/DMARC for a TeamBuilder domain
  (so inboxes may mark invites as suspicious), and Google can suspend accounts that send
  automated mail. Tell pilot invitees to check spam.
- Revisit when you have a TeamBuilder domain. The Edge Function mailer is written behind one
  `sendMail()` function, so switching to a transactional provider is a one-file change plus the
  dashboard SMTP settings.

### D7: MFA caveats

- TOTP only. Supabase hosted has no backup codes. A lost authenticator locks the user out until
  the operator removes the factor (runbook 11.4). Mitigation: the enrollment screen nudges users
  to enroll a **second** authenticator.
- Leaked-password protection (HaveIBeenPwned) is a **Pro plan** feature and you are on Free (R2). Until then, the app
  adds a client-side k-anonymity check on `/set-password` (defense in depth, bypassable).
- MFA is required for **every** role (Q5), because members can read all applicant personal data.
  A user without MFA can sign in, enroll, and see their own invitations, but reads no tenant data
  and cannot accept an invitation until the session is `aal2`.
- Recovery is operator-only (11.4). With no backup codes, a lost authenticator for any user is an
  operator task. Revisit self-service recovery before the user base grows.

### D10: SVG logos

- Scripts in an SVG do not run when it is shown through `<img>`, but they do when the file is
  opened directly, inlined, or used in `<object>`. Treat uploads as hostile.
- Rules: upload only through the `organization-logo` Edge Function (owner, recent MFA); size at most
  100 KB; parse and **sanitize with an element/attribute allowlist** (no `script`, `style`,
  `foreignObject`, `image`, `use`, `a`, animation elements, event attributes, external
  references, DOCTYPE, or entities); re-serialize; reject on any doubt. No client write access to
  the bucket. Private bucket, read through short-lived signed URLs, rendered only via `<img>`.
- Default logo is a bundled static SVG when none is uploaded.
- Acceptance: a test corpus of known SVG XSS payloads must all be neutralized or rejected.
- GitHub Pages cannot set response headers, so the strongest protection (a CSP header) is
  unavailable. Phase 6 evaluates a `<meta>` CSP and hosting behind a layer that can set headers.

## 3. Threat model (what we defend against)

| Threat                                                 | Primary control                                                                     |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Member of org A reads or writes org B data             | RLS on every table, composite FKs, storage policies, automated cross-tenant tests   |
| Read-only member writes data                           | Writer helper in every write policy and RPC; UI is secondary                        |
| Privilege escalation (member to admin, admin to owner) | Role changes only through RPCs; owner protected; no self-change; single-owner index |
| Stolen password / phished admin                        | MFA `aal2` in RLS, step-up for sensitive actions, notifications, audit log          |
| Compromised admin plants persistent access             | Admin grants need step-up, notify owner, are audited and revocable                  |
| Invitation abuse (spam relay, account enumeration)     | Rate limits, uniform responses, no secrets in notification mail                     |
| Invite or reset link consumed by mail scanners         | Token exchange happens only on the client (`verifyOtp`), never on GET               |
| Malicious SVG, CV or job-spec upload                   | Sanitizer, MIME and size limits, strict object-name patterns, private buckets       |
| Org deletion mistakes or malicious deletion            | Owner only, step-up, typed confirmation, grace period, restore, audit               |
| Data left behind after deletion                        | Purge job incl. storage via API; documented backup retention                        |
| Residual data in the browser (shared computer)         | Clear OCR cache and stores on sign-out and org switch                               |
| Operator error shipping a bad migration to production  | Staging first, production environment approval, `db push --dry-run`, DB tests in CI |

## 4. Target permission model

### 4.1 Roles

| Capability                                        | member | admin | owner |
| ------------------------------------------------- | :----: | :---: | :---: |
| Read all organization hiring data                 |  yes   |  yes  |  yes  |
| Create, edit, delete boards, stages, applicants   |   no   |  yes  |  yes  |
| Add notes, star, move, hire, reject, upload files |   no   |  yes  |  yes  |
| Run CV fit analysis (uses shared Kilo quota)      |   no   |  yes  |  yes  |
| Export to Excel (UI policy, audited, see D2)      |   no   |  yes  |  yes  |
| View member list (name and role)                  |  yes   |  yes  |  yes  |
| View member e-mails, invitations, audit log       |   no   |  yes  |  yes  |
| Invite members or admins, revoke invitations      |   no   |  yes  |  yes  |
| Change member and admin roles, remove them        |   no   |  yes  |  yes  |
| Touch the owner (role, removal)                   |   no   |  no   |  n/a  |
| Change or remove yourself                         |   no   |  no   |  no   |
| Leave the organization                            |  yes   |  yes  |  no   |
| Rename organization, change logo                  |   no   |  no   |  yes  |
| Transfer ownership (target must accept)           |   no   |  no   |  yes  |
| Delete or restore the organization                |   no   |  no   |  yes  |

### 4.2 Invariants (enforced in the database)

1. Exactly one `owner` per active organization (partial unique index plus triggers).
2. The owner row cannot be deleted, demoted, or left except through the transfer or purge path.
3. No one changes or removes their own membership except by leaving (non-owners).
4. Invitations can only grant `admin` or `member`, never `owner`.
5. Roles are read live from `organization_members` on every statement. They are never taken from
   JWT claims, `user_metadata`, or the client, so a removal applies immediately.
6. A soft-deleted organization grants no data access to anyone. The owner can only restore it.
7. All new tables have RLS enabled, no `anon` grants, and explicit `authenticated` grants.

### 4.3 MFA requirement

| Situation                                                                     | Required                                         |
| ----------------------------------------------------------------------------- | ------------------------------------------------ |
| Any access to org data (every role)                                           | Session `aal2` (checked in helper functions)     |
| Reading own memberships and invitations                                       | `aal1` (so the UI can route to MFA enrollment)   |
| Admin grants, removing an admin, transfer, delete, logo, rename, org creation | Step-up: a TOTP `amr` entry newer than 5 minutes |
| Members                                                                       | Same: `aal2` required (Q5)                       |

Helpers read `auth.jwt() ->> 'aal'` and `auth.jwt() -> 'amr'` timestamps. Accepting an invitation
also needs `aal2`; own memberships and pending invitations stay readable at `aal1` so the UI can
route to enrollment.

## 5. Data model changes

New or changed objects (all migrations are additive and ordered; the single-owner index is
created only after the owner pre-step passes):

- `organizations`: add `created_by`, `logo_path`, `deleted_at`, `deleted_by`, `purge_after`;
  check name length 2 to 80 and trimmed. Names are labels, not unique; the per-user duplicate rule
  and reserved names are in 12.2.
- `organization_members`: add `invited_by`, `updated_at`, `role_changed_by`; partial unique index
  `(organization_id) where role = 'owner'`; before-delete and before-update guard triggers.
- `organization_invitations`: `id`, `organization_id`, `email` (lower-cased), `role`
  (`admin` or `member`), `invited_by`, `created_at`, `expires_at` (default now plus 7 days),
  `status` (`pending`, `accepted`, `declined`, `revoked`), `resolved_at`, `resolved_by`. Partial
  unique `(organization_id, email) where status = 'pending'`.
  **No token.** Acceptance is bound to the signed-in user's **confirmed** e-mail
  (read from `auth.users`, not from the JWT), so there is no secret in any notification e-mail
  and nothing to leak.
- `organization_creation_grants`: `email` (unique, lower-cased), `remaining`, `granted_at`,
  `note`. RLS on, no policies, no grants: reachable only through RPCs.
- `ownership_transfers`: `organization_id`, `from_user`, `to_user`, `created_at`, `expires_at`,
  one pending row per organization.
- `organization_audit_log`: append-only (`organization_id`, `actor_id`, `action`, `target`,
  `detail` jsonb without personal data beyond ids and e-mails of members, `created_at`).
  Triggers block update and delete. Retained 12 months, minimal tombstone kept after purge.
- `rate_limits`: counters for invitation and creation RPCs.
- Storage: bucket `org-logos` (private, `image/svg+xml`, 100 KB). Object-name checks on the
  `cvs` (`<uuid>/cv.pdf`) and `job-specs` (`<uuid>/job-spec.pdf`) policies.

Helper functions move to a `private` schema (not exposed through PostgREST), use
`set search_path = ''`, and are the only place roles are interpreted:

- `private.org_role(org)`, `private.is_org_reader(org)` (member or higher, not deleted, MFA rule),
  `private.is_org_writer(org)`, `private.is_org_admin(org)`, `private.is_org_owner(org)`,
  `private.recent_mfa(seconds)`.
- All existing policies switch: `select` uses `is_org_reader`; `insert`, `update`, `delete` use
  `is_org_writer`. Storage policies, `create_board`, `add_board_column`, `delete_board_column`,
  `reorder_board_columns`, and `record_applicant_edit_event` follow the same rule.

Public RPCs (all `security definer`, `search_path = ''`, `execute` revoked from `anon`, granted to
`authenticated`, each re-checks caller, role, MFA, and rate limits itself):

`create_organization`, `my_creation_allowance`, `my_pending_invitations`, `create_invitation`,
`revoke_invitation`, `accept_invitation`, `decline_invitation`, `list_members`,
`change_member_role`, `remove_member`, `leave_organization`, `rename_organization`,
`request_ownership_transfer`, `accept_ownership_transfer`, `cancel_ownership_transfer`,
`delete_organization`, `restore_organization`, `record_export`, `list_audit_log`.

Direct client writes to `organizations`, `organization_members`, `organization_invitations`,
`ownership_transfers`, and the audit log stay impossible (no grants).

## 6. Flows

### 6.1 First client

1. Operator runs `npm run ops:grant-org -- --email client@example.com` which prints SQL. Operator
   pastes it into the Supabase SQL editor (creates a grant with `remaining = 1`), then invites the
   same address from Authentication, Users, Invite user.
2. Client opens the link. The app exchanges the token (`verifyOtp`), then `/set-password`,
   then **MFA enrollment** (QR, verify, nudge for a second factor), then `/create-organization`.
3. `create_organization(name)` verifies the confirmed e-mail has an unused grant, requires step-up,
   inserts the organization and the owner membership, decrements the grant, and writes the audit
   row in one transaction.
4. Client lands on the Overview as owner.

### 6.2 One person, many organizations

- A person is one `auth.users` row. Organizations attach to it through `organization_members`.
  The Supabase invite is only ever used to create the **account**. It is never needed again.
- To let an existing user create another organization, the operator adds another grant for that
  e-mail. `my_creation_allowance` makes the "Create organization" entry appear in the switcher.
- To add an existing user to an organization, an admin sends a member invitation (6.3).

### 6.3 Inviting members

1. Admin or owner opens Members, Invite (e-mail and role). The client calls Edge Function
   `invite-member` with the user's JWT.
2. The function calls `create_invitation` as the user (authorization, MFA, step-up for admin
   invites, rate limits, audit). It then looks up whether the e-mail already has an account
   through a service-role-only function.
3. New e-mail: `inviteUserByEmail` (redirects to the site root). Existing e-mail: a plain
   notification e-mail saying "you have a pending invitation, sign in to review it" with **no
   token and no deep link parameters**.
4. The response is identical in both cases, so it never reveals whether an account exists.
5. Following the e-mailed link, a new person chooses a password and a name and enrols an authenticator
   (when MFA is required). Signing in with the invited address is the acceptance: the organizations
   store calls `claim_my_invitations` before it reads memberships, on every load and every window
   focus, so a person who was invited while already signed in joins without reloading. The function
   does nothing before the second factor is done, skips an organization whose name clashes with one they
   already belong to (that invitation stays pending and is the only thing the **Invitations** page is
   still for), and records the join in the audit log as automatic. `accept_invitation` and
   `decline_invitation` remain as the explicit fallback.
6. The Supabase invite link has its own lifetime (set to 24 hours). The organization invitation
   lasts 7 days. After the link expires an admin uses **Resend**, which re-invites the
   unconfirmed account. This must be verified in staging.

### 6.4 Role changes, removal, leaving

- `change_member_role`: admin or owner; target not owner and not self; promoting to admin needs
  step-up and notifies the owner by e-mail. A promoted user without MFA gets no data until they
  enroll (the router sends them to enrollment).
- `remove_member`: same rules. Removing an admin needs step-up.
- `leave_organization`: member or admin. The owner must transfer or delete.

### 6.5 Ownership transfer

Owner chooses a current admin with MFA enrolled, with step-up. The target must **accept** within 7
days. On acceptance the target becomes owner and the previous owner becomes admin in one
transaction. The owner can cancel while pending. Notifications go to both.

### 6.6 Deleting an organization

1. Owner, step-up, types the organization name. `delete_organization` sets `deleted_at` and
   `purge_after = now + 7 days`. Every helper now denies all members. The owner sees a banner and
   a **Restore** action.
2. A daily pg_cron job calls Edge Function `purge-organizations` (shared-secret header) for
   organizations past `purge_after`. The function deletes the storage objects (CVs, job specs,
   logo) through the Storage API, then deletes the organization row. Foreign keys cascade to all
   tenant tables including hiring history. A purge flag lets the cascade pass the owner guards.
3. A tombstone (organization id, timestamps, acting user id) remains in an audit table.
4. Documented limits: Supabase backups keep deleted data until they age out, and text already sent
   to Kilo cannot be recalled. State both in the privacy notice.

### 6.7 Logo

Owner uploads an SVG. `organization-logo` verifies owner and step-up, sanitizes, writes
`<organization-id>/logo.svg` with the service role, and stores `logo_path`. Clients fetch a short
signed URL and use `<img>`. Removing the logo falls back to the bundled default.

## 7. Defense layers (summary)

1. **Authentication:** invite-only accounts, strong passwords, MFA for every role, tight Supabase
   rate limits (CAPTCHA deferred, R3).
2. **Database:** RLS plus role helpers, composite FKs, guard triggers, restricted RPCs.
3. **Edge Functions:** verify JWT, authorize through user-context RPCs before any service-role
   action, strict CORS, uniform errors, per-organization quotas for fit analysis.
4. **Storage:** private buckets, strict object names, role-aware policies, short signed URLs.
5. **Client:** permission composable disables writes for members and hides admin screens
   (cosmetic; never the only control), clears caches, guards against stale cross-org responses.
6. **Operations:** staging first, approval gate for production, dashboard checklist, runbooks,
   advisor scans, audit log review.

## 8. Gaps from the audit and where they are fixed

| Gap from the audit                                               | Fixed in                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Roles not enforced                                               | Phase 1                                                                    |
| No cross-tenant tests                                            | Phase 0, 1                                                                 |
| Signed URLs live up to 1 hour                                    | Phase 6 (120 seconds, on demand)                                           |
| `storage-api.ts` job-spec update lacks an organization filter    | Phase 6                                                                    |
| CV object unreachable once the applicant row is deleted          | Phase 6 (delete the object first, purge handles the rest)                  |
| Fit-analysis cache poisoning and Kilo cost abuse by insiders     | Phase 3 (writer-only, per-org daily quota; requirements keyed server-side) |
| Cloud auth configuration unverifiable from the repo              | Phase 0 checklist, section 10                                              |
| No membership audit trail, last-owner protection, owner transfer | Phase 1, 2                                                                 |
| OCR text cache (applicant personal data) persists in IndexedDB   | Phase 6 (clear on sign-out and org switch)                                 |
| Stale responses from a previous org after switching              | Phase 6 (request epoch guard, tested)                                      |
| No response-header CSP on GitHub Pages                           | Phase 6 (evaluate)                                                         |

## 9. Roadmap

Each phase ships as its own pull request, goes to `staging` first, is verified there, then to
`main`. Because both deploy workflows run `supabase db push` automatically, **production
approval must be gated** (section 10.9) before Phase 1 merges.

### Phase 0: safety net (no behaviour change)

- [x] Database test harness: pgTAP under `supabase/tests/database/` and `npm run test:db`
      (needs Docker and `npx supabase start`).
- [x] CI job `Database tests` in `ci.yml` (starts only the database containers). It runs on every
      pull request. **Your step:** after it has passed once, add `Database tests` to the
      `Protect main` ruleset required checks (Settings, Rules, Rulesets, Protect main).
- [x] Security lint (`00_security_baseline.test.sql`, 14 assertions): RLS on every `public` table,
      no `anon` or PUBLIC privileges, an exact `authenticated` grant matrix, exact allowlists of
      callable functions, pinned `search_path` on every `security definer` function, no public
      buckets, no always-true policies, every policy bound to membership or the caller, and new
      tables and functions inherit no grants. Adding a table or RPC without updating the matrix
      fails CI on purpose.
- [x] Baseline isolation suite (`01_cross_tenant_isolation.test.sql`, 80 assertions): two
      organizations, reads, direct writes, re-parenting, spoofed authors, forged audit events,
      RPCs, and storage for a member of each, a user with no membership, and `anon`, plus
      positive controls so the suite cannot pass by denying everything. Mutation-checked: opening
      a read policy, an update policy, a TRUNCATE grant, or a storage policy each fails it.
- [x] Migration `20261204000000_least_privilege_grants.sql`. **Finding from the baseline:**
      `authenticated` held TRUNCATE (which ignores RLS), TRIGGER, REFERENCES, and MAINTAIN on the
      tenant tables, and `anon` could execute `set_updated_at()`, because Supabase's default
      privileges grant everything on new tables. All revoked, and default privileges for new
      objects in `public` are removed. The app only uses select, insert, update, and delete.
- [ ] Complete the dashboard checklist in section 10 on **staging**, then production (you).
- [ ] Production deploy gate: you create the `production` environment (10.9); I add
      `environment: production` to the `migrations` job of `deploy.yml` only.
- Not yet verified: that production and staging already match the local grants (the verification
  queries in `supabase/tests/verify_production.sql` are added with the dashboard checklist).
- Acceptance: tests pass in CI; Security Advisor shows no warnings you cannot justify.

### Phase 1: roles in the database

- [ ] Run the owner pre-step (11.1) on staging and production (you). **The migration refuses to
      run, and rolls back, until every organization has exactly one owner.** Verified locally with
      two owners and with zero owners.
- [x] Migration `20261205000000_roles.sql`: `private` helpers, organization columns, single-owner
      index, owner guard and audit triggers, append-only `organization_audit_log`.
      `rate_limits` moves to Phase 2, where the first rate-limited RPC lands.
- [x] Every RLS policy, storage policy, and board RPC rewritten to reader and writer helpers.
      Storage inserts and updates accept only `<uuid>/cv.pdf` and `<uuid>/job-spec.pdf`.
      The old `public.is_org_member`, `is_org_admin`, and `can_access_*` functions are dropped.
- [x] `fit-analysis` refuses members, non-members, and deleted organizations. It still has to be
      deployed with the migration: both workflows do that on push.
- [x] Seed scripts create the first member as owner and later ones as admin.
- [x] `supabase-config.spec.ts` fails if `private` is ever exposed through the Data API.
- [x] Tests: `02_role_matrix.test.sql` (76 assertions) covers member, admin, owner, removed member,
      soft-deleted organization, storage names, and the invariants. Eight mutations (member write
      policy, owner guard, single-owner index, deleted-organization check, storage name check, RPC
      permission check, audit trigger, audit grant) each fail the suites.
- Known gap carried to Phase 2: admins and owners cannot yet change roles or members through the
  app. That needs the audited RPCs, because direct table writes stay closed to clients.
- Compatibility: the published website only uses tables and RPCs whose names and signatures are
  unchanged. A member who opens it can read everything, and write actions now fail with a
  permission error until Phase 5 disables those controls.
- [ ] DB tests: role matrix for every table, storage, and RPC; aal1 versus aal2; soft-deleted
      organization denial; invariants 1 to 7.
- `private.mfa_ok()` ships as a stub returning true so no one is locked out before the MFA UI exists
  (Phase 4 turns enforcement on). DB tests already cover both stub states.
- Acceptance: a member cannot perform any write anywhere; a soft-deleted organization is invisible
  to everyone; every invariant has a failing-then-passing test.

### Phase 2: organization lifecycle RPCs

Migration `20261206000000_organization_lifecycle.sql`. All state lives in the `private` schema (row
level security on, no client or service-role grants), and every action is a `security definer`
function that re-checks the caller, role, MFA state, and rate limit itself.

- [x] `create_organization` (needs a grant for the confirmed e-mail, step-up, 5 per hour),
      `my_creation_allowance`, and `scripts/ops-grant-org.mjs` (prints idempotent, validated SQL;
      16 tests). A refused attempt never consumes a grant.
- [x] Invitations without tokens, bound to the confirmed e-mail of the signed-in user:
      `create_invitation` (admin or member only, 30 per user per hour, 100 per organization per day,
      renewing a pending invitation instead of duplicating it), `list_invitations`,
      `revoke_invitation`, `my_pending_invitations`, `accept_invitation`, `decline_invitation`.
- [x] Members: `list_members` (everyone sees names and roles, admins also see e-mails),
      `change_member_role`, `remove_member`, `leave_organization`. Nobody changes themselves; the
      owner is untouchable; admin changes need a fresh authenticator confirmation once enforced.
- [x] `rename_organization` (owner, step-up) and the transfer flow `request_ownership_transfer`
      (target must be a current admin, with an authenticator once enforced), `accept_ownership_transfer`,
      `cancel_ownership_transfer`, `my_pending_ownership_transfers`. The owner override is switched
      on only inside the acceptance transaction and verified off afterwards.
- [x] `delete_organization` (typed name, step-up, 7 days), `my_deleted_organizations`,
      `restore_organization`, and the service-role-only `organizations_due_for_purge`,
      `organization_storage_paths`, `purge_organization`. The audit log keeps a tombstone.
- [x] `record_export` and `list_audit_log` (admins and owners).
- [x] Notifications are queued in `private.notifications` inside the same transaction as the
      action (admin granted, ownership requested or accepted, deletion scheduled). Phase 3 sends them.
- [x] **MFA switch.** `private.mfa_enforced()` returns false for now, so no session needs MFA and
      step-up checks pass. Phase 4 flips it to true in one migration. `07_mfa_enforced.test.sql`
      already runs the whole surface with it switched on (inside a rolled-back transaction).
- [x] Name rules from 12.2: reserved names, 2 to 80 characters, accent- and case-insensitive
      duplicate check against the acting person's own memberships only.
- [x] Tests: files `03` to `07` (create, invitations, members and transfer, delete and purge, MFA
      enforced) and a baseline update: 445 assertions across the suite. Thirteen hand-made mutations
      (for example accepting any person's invitation, letting the owner leave, skipping the typed
      name, accepting password sign-ins as step-up) must each fail them.
- Deferred to Phase 3: sending e-mail, deleting storage objects before `purge_organization`, the
  daily purge schedule, and the reminder e-mails on days 3 and 6.
- Deferred to Phase 5: the disambiguation label in the switcher for same-named organizations
  (the data is already available: role and organization id).

### Phase 3: Edge Functions

Migration `20261207000000_notifications_logos_quotas.sql` and four Edge Functions.

- [x] `supabase/functions/_shared/`: `http.ts` (strict CORS allowlist, JSON body limit, constant-time
      secret check, database error mapping that never leaks internals), `mail.ts` (templates that escape
      HTML, refuse header injection, and link only to the site), `svg.ts`, `flows.ts` (the three flows
      with injected dependencies, so they are unit-tested without a network), and `runtime.ts` (the
      only file that touches Supabase clients and SMTP).
- [x] `invite-member`: the caller's JWT creates the invitation through `create_invitation`
      (authorization, MFA step-up for admin invites, rate limits, audit) **before** anything is sent.
      A new or unconfirmed address then gets the Supabase invite; an existing account gets a plain
      notice with **no token and no link except the site**. The response is identical in every case,
      so it cannot be used to discover who has an account.
- [x] `organization-logo`: owner and step-up are checked first, then the SVG is parsed against a strict
      allowlist and **rebuilt** from the parts understood, never "cleaned". The file is stored under
      `<organization-id>/logo.svg` in the private `org-logos` bucket. Clients can read it, never write.
- [x] `organization-maintenance`: called by pg_cron with a shared secret (`verify_jwt = false`, constant
      time comparison, 32 character minimum). It queues the day 3 and day 6 deletion reminders, drains
      the e-mail outbox (retries for failures, gives up after 5 attempts), and purges organizations
      past their grace period: stored files first, then `purge_organization`. A failed file deletion
      stops that organization's purge and is retried on the next run.
- [x] `fit-analysis`: refuses members, non-members, and deleted organizations, and spends a per-person
      (60 an hour) and per-organization (200 a day) quota before calling Kilo.
- [x] Every admin grant by a signed-in person queues a notice to the owner (trigger, so no code path
      can skip it); operator changes and ownership transfers do not, because they have their own trail.
- [x] Both deploy workflows validate and set the SMTP and maintenance secrets and deploy all four
      functions; the production migrations job waits for the `production` environment approval.
- [x] `npm run ops:schedule-jobs` prints the pg_cron SQL (secret read from the Vault, never written into
      the job). Verified against a local pg_cron and Vault.
- [x] Tests: `08_notifications_logos_quotas.test.sql` (DB), and 190+ unit tests: 149 SVG cases (hostile
      corpus, element and attribute allowlists, size and depth limits, idempotence), the three flows,
      mail escaping, HTTP helpers, and both operator scripts. 35 mutants of the sanitizer, flows, mail,
      HTTP helpers, and the new database functions must each fail them.
- Not testable locally: the functions could not boot in the local Edge runtime (it cannot reach
  jsr.io from this machine) and nothing can send mail. They compile with `deno check`, and the logic
  is covered by the unit tests. **Verify on staging with the checklist in 11.6 before production.**

### Phase 4: authentication and MFA in the app

**Deviation from the original plan:** enforcement is an **operator switch**, not a migration. A
migration deploys automatically on every push, so it could lock people out at a moment nobody chose.
Migration `20261208000000_mfa_switch.sql` ships with enforcement **off**; you turn it on, per
environment, with one SQL statement once the owners have enrolled (runbook 11.8). Turning it on is
refused while any organization owner (including owners of an organization in its deletion grace
period) has no verified authenticator, so the switch cannot lock an organization out of its own data.
Turning it off is always allowed (incident recovery). If the settings row is ever missing, the
database enforces (fail closed).

- [x] Authenticator setup (`/mfa-setup`: QR code, manual key, 6 digit confirmation; abandoned attempts
      are removed), sign-in challenge (`/mfa-challenge`), and the step-up dialog (a code confirmed in
      the last 5 minutes) that appears before sensitive actions. State lives in `stores/mfa.ts`, which
      does not import the auth store, so the sign-out reset has no import cycle.
- [x] Router order (`lib/route-policy.ts`, a pure decision table with its own tests): sign in, then the
      second factor, then the organization. A person with a pending challenge or setup never reaches an
      organization page, and an invite finishes password choice before being asked for an authenticator.
      The redirect after the challenge only accepts paths inside the app (`safeRedirect`).
- [x] Account page: list, add, and remove authenticators (removing needs a fresh code, and the last one
      cannot be removed while MFA is required). The password change also needs a fresh code.
- [x] Password rules: at least 12 characters with lower case, upper case, a number, and a symbol, not
      containing the e-mail name, at most 72 bytes. Enforced by the login service
      (`config.toml`, mirrored in the dashboard, 10.2) and checked in the browser for early feedback.
      The browser also asks the public leaked-password list using k-anonymity (only the first 5 hash
      characters leave the browser; failure never blocks) and warns once before accepting such a
      password (R2: the server-side check needs Pro).
- [x] `config.toml`: TOTP enrol and verify on, password policy, `secure_password_change`.
- [x] Tests: `07_mfa_enforced` (the whole surface with enforcement on) and `09_mfa_switch` (operator-only
      access, refuses while an owner is unenrolled, fail closed, single row), 160 unit tests (JWT
      reading, step-up window, code parsing, routing table, the store, the screens, the QR handling),
      and an end-to-end run against local Supabase with a real authenticator code: aal1 reads nothing,
      aal2 works, a wrong code is refused, the switch refuses and accepts as designed.
- Found by the end-to-end run: the login service returns the QR code as raw SVG text, and the client
  library wraps it in an unencoded data address, which breaks at the first `#`. `qrImageSource`
  re-encodes it and refuses anything that is not a clean SVG (tested with the real 321 KB response).
- Accepted limit (R6): authenticators have no backup codes. Losing every device needs the operator
  (11.4). Add a second authenticator right after the first.

### Phase 5: organization and member management UI

- [x] `/create-organization` (name, grant-aware: the form is disabled with an explanation when
      `my_creation_allowance` is 0) and the switcher entry "Create organization".
- [x] `/invitations`: pending invitations and ownership requests with explicit Accept and Decline. It
      is reachable without an organization (`WITHOUT_ORGANIZATION` in `route-policy.ts`), as are
      `/no-organization` and `/create-organization`; everything else still needs a membership.
- [x] `/organization` (settings): owner can rename, upload or remove the SVG logo (100 KB checked in the
      browser, sanitised again on the server), transfer ownership, and delete with a typed-name
      confirmation. Admins see the details read-only plus the audit list. A deleted organization shows
      a banner with Restore in `AppShell`.
- [x] `/members` (admin and owner): list, invite (admin or member), resend, withdraw, change role,
      remove; members can only read the list and leave. Nobody can act on the owner or on themselves.
- [x] `usePermissions()` (`src/lib/use-permissions.ts`) reads the role live from the active membership.
      Every write control is disabled (not hidden) for members with the same reason text
      (`READ_ONLY_REASON`), and the handlers behind them return early too.
- [x] `assertCanWrite()` (`src/lib/write-guard.ts`) runs first in all 19 write functions of the API
      modules, so a member's write is refused before a request leaves the browser. It is a courtesy:
      the database refuses the same write (D2). An unknown role is let through so the database decides.
- [x] Export to Excel is shown to admins and owners only, and writes a `record_export` audit row
      (organization, row count) before the file is created. If the audit row cannot be written, no file
      is created (R4).
- [x] Errors from lifecycle actions pass through `toOrgError`: only known plain messages reach the screen,
      everything else becomes "That did not work. Try again in a moment."
- [x] The organization-admin store drops responses that arrive after the organization changed (epoch
      guard), asks for a fresh authenticator code before sensitive actions and retries once when the
      server asks for a newer one, and is reset on sign-out and organization switch through
      `src/lib/reset-workspace.ts`.
- [x] Switcher: organizations with the same name get a role and short id label
      (`organizationLabels`) so two clients with similar names cannot be confused.
- Tests (added to the existing suites, 1082 unit tests in total): `permissions.spec.ts` (role helper,
  composable, guard, and every one of the 19 guarded write functions refused for a member and not
  blocked for an admin, reads open), `org-views.spec.ts` (Members, Invitations, CreateOrganization,
  NoOrganization, OrganizationSettings per role), `applicant-drawer-permissions.spec.ts`, per-role
  cases in the stage bar, card, column dialog and Overview export specs, `route-policy.spec.ts`
  (`WITHOUT_ORGANIZATION`), `org-errors.spec.ts`, and `organization-admin.spec.ts` (53 cases).
- Mutation checks: 38 of 38 removed guards, widened role checks and dropped audit calls were caught.
  The first run caught 34; the four that survived were handler guards that the disabled controls hid
  from the tests (stage field Enter, note save, export handler, drawer note button), and each now has
  a test that calls the handler directly.
- Found by the tests: the drawer's profile fields were only visually read-only, so a member's typed
  input still reached the store and the autosave queue. The drawer handlers now refuse it.
- Accepted limit: a member can still open the browser's developer tools and call a store action, which
  is why the database is the protection (D2); the screen only avoids pointing at things that fail.

### Phase 6: hardening and cleanup

- [x] Signed URLs: 120 seconds, created on demand, never cached.
- [x] `storage-api.ts` job-spec update filters by organization; delete the CV object before the
      applicant row; add object-name regexes to storage policies if not already done.
- [x] Clear the OCR IndexedDB cache on sign-out and organization switch (personal data at rest).
- [x] Request-epoch guard so a slow response from the previous organization can never populate
      the new one (unit test with delayed mocks).
- [x] Evaluate a `<meta http-equiv="Content-Security-Policy">` and report what GitHub Pages cannot
      enforce; decide on a header-capable host if the risk is not acceptable. (Shipped; framing is
      covered by a best-effort script only, see ADR-031. A custom domain would close it.)
- [x] Dependency audit in CI (`npm audit --omit=dev`), secret scanning, Dependabot.
- [x] Final external-style review: the `security-audit` skill was run (`AGENT_SECURITY_REPORT.md`).
      The `cp-code-audit` skill was not run; do it before the first paying client if wanted.

### Phase 7: documentation and rollout

- [x] Move durable facts into `docs/ARCHITECTURE.md`, `AGENTS.md`, `docs/DECISIONS.md`,
      `README.md`; add `docs/RUNBOOKS.md` from section 11.
- [x] Privacy notice items: Kilo, backups, retention, deletion grace period (`docs/RUNBOOKS.md`).
- [ ] Staging soak (at least one week with two real accounts in two organizations), then
      production, then remove the operator pre-step instructions.

## 10. Supabase dashboard checklist (do on staging first, then production)

Menu names can shift slightly between dashboard versions. Where one is missing, tell me what you
see and I will adapt the step.

1. **Disable public sign-up.** Authentication, Sign In / Providers, turn off **Allow new users to
   sign up**. This is the single most important setting: it means only invited accounts exist.
   Also turn off anonymous sign-ins and manual linking.
2. **Email provider.** Authentication, Sign In / Providers, Email: keep **Confirm email** on, set
   minimum password length 12, require lower, upper, digits, and symbols, turn on **Secure password
   change**. Leave **Prevent use of leaked passwords** off: it needs the Pro plan (R2).
3. **MFA.** Authentication, Multi-Factor: enable **TOTP** enroll and verify. Leave phone off.
4. **SMTP.** First, on the Google account `app.teambuilder@gmail.com`: turn on 2-Step Verification
   (Google Account, Security), then Security, 2-Step Verification, App passwords, create one named
   `TeamBuilder Supabase`, and copy the 16 characters. Then in Supabase: Project Settings,
   Authentication, SMTP Settings (in newer dashboards: Authentication, Emails, SMTP Settings),
   switch on **Enable custom SMTP** and fill in: Sender email `app.teambuilder@gmail.com`, Sender
   name `TeamBuilder`, Host `smtp.gmail.com`, Port `465`, Username `app.teambuilder@gmail.com`,
   Password the app password. Save. Then Authentication, Rate Limits, set e-mails per hour to a
   realistic value (Gmail allows about 500 a day). Do this on **staging and production** (each is a
   separate project and needs its own entry). Send yourself a test invite from Authentication,
   Users, Invite user, and confirm it arrives from the new address.
5. **Email templates.** Authentication, Email Templates. Invite and Reset password must link to
   `{{ .SiteURL }}?token_hash={{ .TokenHash }}&type=invite` and `type=recovery`, as today. Add a
   short line saying who sent the invite and that the link is personal. The site root stays the
   only link target.
6. **URL configuration.** Site URL is `https://michielhbrand.github.io/TeamBuilder/` (production)
   and `.../TeamBuilder/staging/` (staging). Redirect URLs contain only those origins (plus
   localhost on staging only). No wildcards.
7. **Link lifetimes and sessions.** Authentication, Sessions (or Project Settings, JWT): JWT expiry
   3600 seconds or less, enable **refresh token rotation**, set the reuse interval to 10 seconds.
   Set the invite and reset OTP expiry to 24 hours (Authentication, Providers, Email, **Email OTP
   expiration**; value 86400). Session time-box and inactivity timeout need Pro and are deferred (R2).
8. **Attack protection.** CAPTCHA is deferred to a future release (R3), and hCaptcha is excluded.
   Instead set Authentication, Rate Limits (sign-ins, token verifications, e-mails per hour) to the
   lowest values that still work for you. Leaked-password protection is Pro-only (R2).
9. **Production deploy gate (GitHub).** The workflow order is already correct: in `deploy.yml` the
   `migrations` job needs `build`, and both the `functions` and `deploy` (website) jobs need
   `migrations`, so the database always changes **before** the website is published. What is
   missing is a **human pause** before the migration runs: today a merge to `main` migrates the
   production database immediately. Your existing environments do not help, because `github-pages`
   and `staging` only attach to the final website job, which runs after the migration. To add the
   pause: GitHub, repository Settings, Environments, New environment, name it `production`, tick
   **Required reviewers**, add yourself, leave **Prevent self-review** off (you are the only
   collaborator), Save. I then add `environment: production` to the `migrations` job only. Every
   push to `main` then waits at that job until you open the run and click **Review deployments**,
   Approve. Staging is unchanged. The repository is public, so this works on the free plan.
   Keeping the order "migrate first, then publish" has one rule that I enforce in every phase:
   a migration must keep working for the previously published website (expand first, remove
   old things in a later release), because for a few minutes the new database serves the old
   website.
10. **Extensions.** Database, Extensions: enable `pg_cron`, `pg_net`, and `pgcrypto` (already
    available). They schedule the purge job. Keep the shared secret in Vault (Database, Vault).
11. **Advisors.** Database, Advisors (Security): run it now and after each phase. Every warning
    must be fixed or explained here.
12. **Verify RLS and grants.** SQL editor, run the verification queries I will provide in
    `supabase/tests/verify_production.sql` (RLS on for every table, no `anon` grants, function
    `search_path`s). Paste the result back to me.
13. **Storage.** Storage settings: confirm buckets `cvs` and `job-specs` are private, 10 MB, PDF
    only. The new `org-logos` bucket is created by migration (private, SVG, 100 KB).
14. **Edge Function secrets.** Set `SMTP_FROM`, `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`,
    `PURGE_SHARED_SECRET`, `ALLOWED_ORIGINS` via GitHub Actions secrets, so the deploy workflow
    sets them. Never paste them into chat.
15. **Backups.** Open Database, Backups. To my knowledge Free projects have no managed daily backups
    and pause after about a week of inactivity (verify on the pricing page). That is acceptable
    only while there is no real client data (R2). Upgrade to Pro before the first external client,
    and note the retention window in the privacy notice.
16. **Network and SSL.** Database, Settings: turn on **Enforce SSL**. Network restrictions apply to
    direct database connections only; the app uses HTTPS APIs, so you can restrict direct access
    to your own IP and the Session pooler.
17. **Operator account hygiene.** Enable 2FA on your Supabase, GitHub, and Gmail accounts, and use a
    hardware key or authenticator for each. These three accounts are the root of trust.

## 11. Runbooks (manual operator steps)

### 11.1 Owner pre-step (run once per environment before the Phase 1 migration)

Today every user of the default organization is `owner`. Make `michielsefoon@gmail.com` the only
one. Run in the SQL editor, review the first query's output, then run the update.

```sql
select o.name, m.role, u.email
from public.organization_members m
join public.organizations o on o.id = m.organization_id
join auth.users u on u.id = m.user_id
order by o.name, m.role, u.email;

update public.organization_members
set role = 'owner'
where user_id = (select id from auth.users where lower(email) = 'michielsefoon@gmail.com');

update public.organization_members as m
set role = 'admin'
where m.role = 'owner'
  and m.user_id <> (select id from auth.users where lower(email) = 'michielsefoon@gmail.com')
  and exists (
    select 1
    from public.organization_members as o
    where o.organization_id = m.organization_id
      and o.role = 'owner'
      and o.user_id = (select id from auth.users where lower(email) = 'michielsefoon@gmail.com')
  );

select o.name, count(*) filter (where m.role = 'owner') as owners, count(m.user_id) as members
from public.organizations as o
left join public.organization_members as m on m.organization_id = o.id
group by o.id, o.name
order by o.name;
```

Staging also has the seeded organization "TeamBuilder staging"; the statements above cover it too, because they apply to every organization you belong to
(Q1: everyone else becomes `admin`). The last query must show exactly one owner per organization. The Phase 1 migration begins with a check that raises an exception, and therefore
aborts the deploy safely, when any organization does not have exactly one owner.

### 11.2 Create a client (operator)

1. `npm run ops:grant-org -- --email client@example.com --note "Acme pilot"` prints SQL (default
   allowance 1; add `--count 2` for more). Review it and paste it into the SQL editor of the right
   project. It sets the allowance, so running it twice is harmless.
2. Authentication, Users, **Invite user**, same e-mail.
3. Tell the client to open the e-mail, set a password, enroll an authenticator, and name their
   organization. Confirm in the audit log.

To withdraw an unused grant: `npm run ops:grant-org -- --email client@example.com --revoke`.

### 11.3 Let an existing user create another organization

Run `ops:grant-org` again for the same e-mail. Do **not** send a Supabase invite; they already have
an account. They see "Create organization" after their next sign-in. The e-mail address must be
confirmed, and the person cannot hold two live organizations with the same normalized name.

### 11.4 User lost their authenticator

1. Verify the person out of band (call or a known channel), never by e-mail alone.
2. Authentication, Users, open the user, delete the MFA factor (or `delete from auth.mfa_factors
where user_id = '<id>'`), then ask them to sign in and re-enroll.
3. Write the reason in the incident notes. Phase 6 adds an audit row from the operator script.

### 11.5 Offboard a client or respond to a compromise

Suspend by deleting the user's memberships, or sign them out everywhere (Authentication, Users, the
three-dot menu, **Sign out**). For a compromised admin: remove them, review the audit log, rotate
secrets if the service-role key was ever exposed (it never reaches the browser).

### 11.6 Set up the functions (once per environment, before the first deploy that contains Phase 3)

Staging first, then production. All values go into **GitHub Actions secrets** (repository Settings,
Secrets and variables, Actions), never into chat or a file in the repository.

1. Secrets shared by both environments: `SMTP_HOST` = `smtp.gmail.com`, `SMTP_PORT` = `465`,
   `SMTP_USER` = `app.teambuilder@gmail.com`, `SMTP_PASSWORD` = the Google **app password** (16
   characters, no spaces), `SMTP_FROM` = `TeamBuilder <app.teambuilder@gmail.com>`.
2. `MAINTENANCE_SECRET` (production) and `STAGING_MAINTENANCE_SECRET` (staging): two different random
   values of at least 32 characters. Generate each with `openssl rand -base64 36`.
3. After the first deploy has created the functions, store the same secret in each project's **Vault**:
   Supabase dashboard, Database, Vault, Add new secret, name `maintenance_secret`, value = that
   environment's maintenance secret.
4. Schedule the job: `npm run ops:schedule-jobs -- --project-ref <20 character ref>` prints SQL. Review
   it and paste it into that project's SQL editor. It needs the `pg_cron` and `pg_net` extensions
   (Database, Extensions, enable both first). `--every 5` is the default; `--unschedule` removes it.
5. Check it ran: SQL editor, `select * from cron.job_run_details order by start_time desc limit 5;`
   and `select * from net._http_response order by created desc limit 5;` (status 200 expected).
6. Rotate any of these secrets by changing the GitHub secret, re-running the deploy workflow, and (for
   the maintenance secret) updating the Vault entry.

### 11.7 Staging checklist for Phase 3 (do this before any production deploy)

1. Invite a brand new address from the Members page. The e-mail must come from
   `app.teambuilder@gmail.com`, show the TeamBuilder logo, and name the platform, the organization, and
   the inviter (name and address). Open the link: you choose a password and a name, enrol an
   authenticator (once MFA is on, 11.8), and land inside the organization with a welcome banner and no
   review screen. Invite an address that already has an account: it gets a plain e-mail with no link
   to anything but the site, and the person is added as soon as they sign in. Remove that person, invite
   them again, and they are added on their next sign-in too. Their account is never deleted by the
   removal; it is cleaned up only after 30 days without any organization or invitation (11.9).
2. As an owner, upload a logo, then a hostile SVG (script, event handler, external link): the second
   must be refused with a plain message.
3. As an admin, promote a member: the new role applies at once, the owner gets no e-mail, and the
   change appears under Recent changes.
4. Delete a throwaway organization; check the owner notice, then (shorten `purge_after` in the SQL
   editor to test) confirm the purge removes the rows **and** the storage objects (Storage, buckets).
5. Confirm `select count(*) from private.notifications where sent_at is null` returns to 0, and that
   a member (not admin) calling fit-analysis gets a 403.

### 11.7a Why invitation e-mails land in spam, and what actually fixes it

Gmail's own address sends through `smtp.gmail.com`, which is properly signed for gmail.com, so most
messages are accepted. What decides the folder is the receiving side's opinion of a new, low-volume
sender: no history, a link in the first message, and a body that looks like an account e-mail. The
message is now plain, personal, names the person who sent it, has a text part, an embedded logo, and a
single link to the app. Beyond that, only these help, in this order:

1. Ask the first few recipients to mark it **Not spam** and add `app.teambuilder@gmail.com` to their
   contacts. This trains the recipient's filter and is the fastest fix.
2. Send from a domain you own (for example `invites@yourdomain`) through a transactional provider
   (Resend, Postmark, Brevo, or Amazon SES) with **SPF, DKIM, and DMARC** set up for that domain. That is
   the real fix for a client-facing product, and it is a change of the five `SMTP_*` secrets only. It
   needs a domain, which the project does not have yet.
3. Do not add tracking pixels, URL shorteners, or attachments other than the inline logo.

### 11.9 Accounts that belong to nobody

Removing a person from an organization never deletes their account. An account is a global identity: the
same person may belong to other organizations, be invited again, or return. What accumulates is therefore
cleaned up on a schedule instead: every maintenance run (5 minutes) asks `public.stale_accounts()` for up
to 20 accounts that have no membership (an organization in its deletion grace period counts), no unexpired
invitation, no permission to create organizations, and no ownership transfer, and that either never
confirmed their address (14 days) or have not signed in for 30 days, and deletes them through the admin
API. A person who signs in resets the clock. The organization, its data and its audit log are never touched.
The run reports `accountsRemoved` and `accountsFailed`; check it in the function logs, or list what would
be removed with `select * from public.stale_accounts(50);` (service role) or the SQL editor.

### 11.8 Turn on multi-factor authentication (per environment, staging first)

Do this only after Phase 4 is deployed there. Nothing changes for anyone until step 4.

1. Dashboard: Authentication, Multi-Factor: **TOTP enroll and verify on** (10.3). Without this the
   setup screen cannot create an authenticator.
2. Sign in as yourself. With enforcement still off nobody is forced, so open Account, **Add an
   authenticator**, scan the code, confirm, then add a **second** authenticator on another device.
3. Ask every organization owner to do the same. Check who is still missing:
   ```sql
   select o.name, u.email
   from public.organizations o
   join public.organization_members m on m.organization_id = o.id and m.role = 'owner'
   join auth.users u on u.id = m.user_id
   where not exists (select 1 from auth.mfa_factors f
                     where f.user_id = m.user_id and f.factor_type = 'totp' and f.status = 'verified');
   ```
4. Switch it on: `select private.enable_mfa_enforcement();`. It refuses, and tells you who is missing, while
   any owner has no verified authenticator. From then on everyone (members included) must confirm a code
   after signing in, and people without an authenticator are sent to setup before they can see data.
5. Check: sign out, sign in, you are asked for the code; a stale session shows the confirm dialog before a
   password change or an admin action.

**Why a new member was not asked for an authenticator before step 4:** enforcement ships off, so until
`private.enable_mfa_enforcement()` is run nobody, new or old, is made to enrol. Once it is on, a newly
invited person is sent through: set a password, a name, then enrol an authenticator; only then are they
added to the organization (`claim_my_invitations` does nothing at the first factor), and they see no
data until they have confirmed a code. Do this on staging before inviting real people, and check it with
a throwaway address.

**If someone is locked out** (lost every device): verify them out of band, then remove their factor
(11.4); they sign in and enrol again. **If everyone is locked out** (for example the authenticator
service is down): `select private.disable_mfa_enforcement();`, fix the cause, and enable it again. Write
down when and why in your incident notes; the switch is the only way to relax this protection.

## 12. Decisions log and accepted risks

### 12.1 Operator answers

| #   | Question                        | Answer                                                           |
| --- | ------------------------------- | ---------------------------------------------------------------- |
| Q1  | Other existing users            | Become `admin` in the default and staging organizations          |
| Q2  | Supabase plan                   | Free. Pro-only features are deferred (R2)                        |
| Q3  | MFA enforcement switch          | Last in Phase 4, after the owner has enrolled                    |
| Q4  | Export                          | UI-only restriction plus audit. Columns are not hidden (R4)      |
| Q5  | MFA for members                 | Yes, every role                                                  |
| Q6  | Deletion grace-period reminders | Yes, day 3 and day 6                                             |
| Q7  | Organization names              | See 12.2                                                         |
| Q8  | CAPTCHA                         | None for now. Cloudflare Turnstile later. hCaptcha excluded (R3) |
| Q9  | Gmail sender                    | Dedicated account `app.teambuilder@gmail.com` (R1)               |

### 12.2 Organization names (Q7)

Recommendation: agree with the principle, enforce it where it cannot leak, and disambiguate
elsewhere.

1. Names are labels, not identifiers. Two unrelated organizations may share a name; identity is the
   id.
2. A user cannot belong to two active organizations whose normalized names are equal (trimmed,
   whitespace collapsed, case- and accent-insensitive). It is checked where the affected user acts:
   `create_organization` against the creator's own memberships, and `accept_invitation` against
   the acceptor's own memberships. The error tells them to ask the inviter to rename, or to
   decline.
3. It is **not** checked at rename. A check there would tell an owner which organizations other
   people belong to. If a rename creates a clash for some member, the switcher appends the role
   and a short id to both entries and nothing breaks.
4. Impersonation guard: the invitation screen and e-mail show the organization name, the inviter's
   e-mail, and the organization's creation date. A small operator-editable reserved list
   ("TeamBuilder", "Supabase", "Admin", and similar) cannot be used as a name.
5. Soft-deleted organizations do not count.

### 12.3 Accepted risks

| ID  | Risk                                                                   | Why accepted, and compensating controls                                                                                   | Revisit                                                               |
| --- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| R1  | Gmail (dedicated account, app password) sends all e-mail               | Dedicated mailbox with 2-Step Verification; app password only in Supabase and GitHub secrets; invitees told to check spam | When you have a TeamBuilder domain                                    |
| R2  | Free plan: no leaked-password protection, time-box, or managed backups | No real client data yet; client-side breached-password check; manual care before production migrations                    | **June 2027 or before the first external client, whichever is first** |
| R3  | No CAPTCHA                                                             | MFA for every role, strong password policy, tight Supabase rate limits, uniform auth errors                               | Future release (Turnstile)                                            |
| R4  | Export is restricted in the UI and audited only                        | Members can read the same data through the API anyway; every export is recorded                                           | If low-trust members are onboarded                                    |
| R5  | No response headers (CSP) on GitHub Pages                              | Logos only via `<img>` and sanitized; no user HTML rendered; `<meta>` CSP evaluated in Phase 6                            | When moving to a header-capable host                                  |
| R6  | TOTP has no recovery codes                                             | Second authenticator nudge at enrollment; operator-verified reset (11.4)                                                  | Before the user base grows                                            |

### 12.4 Resolved and still open

- Q7 recommendation (12.2): confirmed.
- Pro upgrade: June 2027 or before the first external client, whichever is first (R2).
- Sending mailbox: `app.teambuilder@gmail.com` is created. The operator still has to enter it
  in the Supabase SMTP settings on staging and production (10.4).
- Open: none. New questions are added here as phases uncover them.

## 13. Test matrix (must exist before each phase merges)

- **Cross-tenant:** for each tenant table, storage bucket, and RPC, a user in org A attempts
  select, insert, update, delete, and call with org B ids, expecting zero rows or an error.
- **Role matrix:** member, admin, owner, non-member, and anonymous against each operation.
- **Invariants:** single owner, no self-change, no owner removal, no `owner` invitation, expired and
  revoked invitations, replayed accept, cross-e-mail accept.
- **MFA:** `aal1` versus `aal2` versus stale step-up for each protected action.
- **Lifecycle:** create, delete, grace period, restore, purge (rows and storage objects gone).
- **Names:** per-user duplicate check at create and accept, reserved names, no cross-user leak at
  rename, soft-deleted organizations ignored.
- **SVG corpus:** known XSS payloads rejected or stripped; valid logos survive.
- **Client:** every write control disabled for members (`permissions.spec.ts`, the per-role cases
  in the component specs); stale-response guard; sign-out clears stores and caches; guards route
  correctly in each state (`route-policy.spec.ts`).
- **Static checks:** the security lint (RLS on, no `anon` grants, pinned `search_path`) runs in CI.
