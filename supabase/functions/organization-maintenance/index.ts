import { runMaintenance } from '../_shared/flows.ts'
import { HttpError, errorBody, timingSafeEqual } from '../_shared/http.ts'
import { adminClient, adminDb, requiredEnv, siteUrl, smtpTransport } from '../_shared/runtime.ts'

// Called by pg_cron (scripts/ops-schedule-jobs.mjs) with a shared secret. It has no browser
// callers, so it answers no CORS preflight and is not reachable with a user token.
Deno.serve(async (request) => {
  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
    })

  try {
    if (request.method !== 'POST') {
      return json({ error: 'Method not allowed.' }, 405)
    }

    const expected = requiredEnv('MAINTENANCE_SECRET')
    const supplied = request.headers.get('x-maintenance-secret') ?? ''

    if (expected.length < 32 || !timingSafeEqual(supplied, expected)) {
      return json({ error: 'Not authorized.' }, 401)
    }

    const report = await runMaintenance(adminDb(adminClient()), await smtpTransport(), siteUrl())

    return json({ ok: true, ...report }, 200)
  } catch (caught) {
    const { status, body } = errorBody(caught)

    if (!(caught instanceof HttpError)) {
      console.error(
        'organization-maintenance failed',
        caught instanceof Error ? caught.name : 'unknown',
      )
    }

    return json(body, status)
  }
})
