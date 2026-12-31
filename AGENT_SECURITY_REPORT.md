# Security Scan Report

## 📋 Executive Summary

> For stakeholders and non-technical readers. Technical detail follows below.

### 🗂️ Scan Details

| Field              | Value                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| Project            | TeamBuilder (Vue 3 + Supabase, GitHub Pages)                                                   |
| Scan Date          | 2026-12-31                                                                                     |
| Scanner            | AI-Assisted SAST / OWASP Security Review, plus live checks against local Supabase and Chromium |
| Review Type        | ☑ Initial                                                                                      |
| Previous Scan Date | N/A (first scan)                                                                               |
| Scope              | Frontend, Edge Functions, migrations and RLS, storage, CI/CD, dependencies, deployed headers   |
| Total Findings     | 6 (5 fixed in this change, 1 accepted limit)                                                   |

### 🛡️ Security Posture

| Dimension                       | Rating | Trend |
| ------------------------------- | ------ | ----- |
| Overall Security                | 🟢     | ↑     |
| Secrets & Credentials           | ✅     | →     |
| Authentication & Access Control | 🟢     | ↑     |
| Injection Vulnerabilities       | ✅     | →     |
| Data Protection (PII/PCI)       | 🟢     | ↑     |
| Security Configuration          | 🟢     | ↑     |

### 📊 Finding Count at a Glance

| Severity    | This Scan | Previous | Change  |
| ----------- | --------- | -------- | ------- |
| 🔴 Critical | 0         | n/a      | n/a     |
| 🟠 High     | 0         | n/a      | n/a     |
| 🟡 Medium   | 1         | n/a      | n/a     |
| 🟢 Low      | 5         | n/a      | n/a     |
| **Total**   | **6**     | **n/a**  | **n/a** |

### ⚠️ Top Security Issues

1. Deleting an applicant or a role board left the uploaded CVs and job specs in storage forever (fixed: files are now removed first, and the delete stops if removal fails).
2. The live functions accepted requests from `localhost` pages (fixed: only when the function runs against a local project).
3. GitHub Pages cannot send frame protection headers, so the site relies on a script to break out of a frame (accepted limit, documented).

### ✅ Security Strengths

- Every table has row level security. Reads need an organization reader role, writes need a writer role, and the role is read live from the database, never from the client.
- `anon` has no table grants and no callable function. The only callable non-security-definer functions are the four board RPCs, which check the role themselves.
- No script injection sinks (`v-html`, `innerHTML`), and every external link uses `noopener`.
- A strict Content Security Policy (no `eval`, one hashed inline script, network limited to the project) was tested in a real browser: 11 application flows gave 0 violations and 7 simulated attacks were blocked.
- Storage buckets are private with type and size limits; links last 120 seconds and are never cached.
- Account and membership changes only go through audited RPCs; the audit log is append-only.
- The maintenance endpoint returns 401 without the shared secret and compares it in constant time.
- No secrets in tracked files; secret scanning and push protection are on; production dependencies audit clean and CI now fails on a high advisory.

### 🎯 Recommended Security Actions

| Priority | Action                                                                                          | Owner    | Target            |
| -------- | ----------------------------------------------------------------------------------------------- | -------- | ----------------- |
| 1        | Ship this change to staging and production so the CSP and the stricter CORS are live            | Engineer | This release      |
| 2        | Enrol two authenticators on each owner, then run `select private.enable_mfa_enforcement();`     | Owner    | Before production |
| 3        | Move to a custom domain (or a host that sets headers) to get `frame-ancestors` and HSTS control | Product  | When convenient   |

---

## 🟡 MEDIUM FINDINGS

### Finding 1: Orphaned personal data after delete

**File:** `src/stores/applicants.ts`, `src/stores/boards.ts`, `src/stores/storage.ts`
**Scope:** Live
**OWASP/CWE:** A04:2021 Insecure Design, CWE-459 (Incomplete Cleanup)
**Impact:** 5/10 | **Likelihood:** 6/10 | **Confidence:** 100% | **Maturity Level:** 2/5

**Evidence:**

```ts
// Before: the row was deleted first, then the file.
// Storage policies find the owner through that row, so the second step removed nothing.
await deleteApplicantRow(id)
await removeCvQuietly(path)
```

**Explanation:** Reproduced against local Supabase: removing the file after the row returned 0 files removed; before the row, 1. A deleted applicant's CV therefore stayed in storage, which conflicts with the promise that deleting an applicant is permanent.
**Potential Fix:** Fixed. Files are removed first, removal failures abort the delete so a retry works, and the link is cleared if the row delete then fails. Covered by 6 unit tests.

---

## 🟢 LOW / INFORMATIONAL FINDINGS

### Finding 2: Localhost origins trusted by deployed functions

**File:** `supabase/functions/_shared/runtime.ts`, `supabase/functions/fit-analysis/index.ts`
**Scope:** Deploy
**OWASP/CWE:** A05:2021 Security Misconfiguration, CWE-942
**Impact:** 3/10 | **Likelihood:** 2/10 | **Confidence:** 100% | **Maturity Level:** 1/5

**Evidence:**

```text
Access-Control-Allow-Origin: http://localhost:5173   (returned by all three deployed functions)
```

**Explanation:** Any page served from a developer's own machine could call the functions with a user's token. Requests still need a valid sign-in, so impact is small.
**Potential Fix:** Fixed. `defaultOrigins()` adds localhost origins only when `SUPABASE_URL` starts with `http://` (a local stack). Test added.

### Finding 3: No frame protection on GitHub Pages

**File:** `index.html`
**Scope:** Deploy
**OWASP/CWE:** A05:2021, CWE-1021 (Clickjacking)
**Impact:** 3/10 | **Likelihood:** 3/10 | **Confidence:** 90% | **Maturity Level:** 3/5

**Evidence:**

```text
Response headers: Strict-Transport-Security, Cache-Control   (no X-Frame-Options, no frame-ancestors)
```

**Explanation:** Pages cannot set headers and a `<meta>` CSP ignores `frame-ancestors`, so the site could be framed by another site.
**Potential Fix:** Mitigated. The hashed boot script hides the page and navigates the top window when framed. This is a best-effort measure, not a guarantee. Full protection needs a host that sets headers.

### Finding 4: CSP not yet on the live site

**File:** `scripts/postbuild.mjs`
**Scope:** Deploy
**OWASP/CWE:** A05:2021
**Impact:** 3/10 | **Likelihood:** 3/10 | **Confidence:** 100% | **Maturity Level:** 1/5

**Explanation:** `grep -c Content-Security-Policy` on the live staging page returned 0 before this change.
**Potential Fix:** Ships with this change; verify on the live page after the deploy.

### Finding 5: Vulnerable dev server (Vite)

**File:** `package.json`
**Scope:** Build
**OWASP/CWE:** A06:2021 Vulnerable Components
**Impact:** 3/10 | **Likelihood:** 2/10 | **Confidence:** 100% | **Maturity Level:** 1/5

**Explanation:** `npm audit` reported a critical advisory for the Vite dev server. It never runs in production.
**Potential Fix:** Fixed (Vite 8.4.6, 0 vulnerabilities). CI now runs `npm audit --omit=dev --audit-level=high`, and Dependabot is enabled weekly.

### Finding 6: Two trigger functions without a pinned search path

**File:** `public.set_updated_at`, `public.prevent_organization_change` (migrations)
**Scope:** Live
**OWASP/CWE:** CWE-427
**Impact:** 1/10 | **Likelihood:** 1/10 | **Confidence:** 80% | **Maturity Level:** 1/5

**Explanation:** Both are plain trigger functions that reference no objects, are not security definer, and cannot be called directly. No exploit path exists.
**Potential Fix:** Accepted. Pin `search_path` the next time those functions change.

---

## ✅ FILES WITH NO FINDINGS

- All `private` schema functions: security definer, empty `search_path`, role re-checked inside.
- `supabase/functions/_shared/svg.ts` logo sanitizer (rebuilds from an allowlist; hostile files rejected, covered by tests).
- `supabase/functions/organization-maintenance/index.ts` (secret required, constant-time compare, nothing logged).
- `src/lib/route-policy.ts` (`safeRedirect` refuses other origins).
- `supabase/config.toml` auth: sign-ups off, 12-character password with all four classes, TOTP on, 1 hour JWT.

## 📊 SUMMARY

| Severity    | Count |
| ----------- | ----- |
| 🔴 Critical | 0     |
| 🟠 High     | 0     |
| 🟡 Medium   | 1     |
| 🟢 Low      | 5     |
| **Total**   | **6** |

| Category                       | Count |
| ------------------------------ | ----- |
| Exposed Secrets                | 0     |
| Injection                      | 0     |
| Broken Access Control          | 0     |
| Security Misconfiguration      | 3     |
| Vulnerable Components          | 1     |
| Insecure Design (data cleanup) | 1     |
| Other                          | 1     |

### Decision Guidance

- No Critical or High findings: nothing blocks a production release.
- The Medium finding is fixed in this change, so ship it before adding more stored documents.
- Operator steps remain (MFA enforcement, production owner SQL); see `docs/RUNBOOKS.md`.
