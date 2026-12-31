import { inviteMember } from '../_shared/flows.ts'
import { HttpError, errorBody, jsonResponse, readJsonBody } from '../_shared/http.ts'
import {
  adminClient,
  adminDb,
  allowedOrigins,
  authenticate,
  siteUrl,
  smtpTransport,
  userDb,
} from '../_shared/runtime.ts'

Deno.serve(async (request) => {
  const origin = request.headers.get('Origin')
  const allowed = allowedOrigins()

  if (request.method === 'OPTIONS') {
    return jsonResponse(null, 204, origin, allowed)
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405, origin, allowed)
  }

  try {
    const { client, email, name } = await authenticate(request)
    const body = await readJsonBody(request, 2048)
    const result = await inviteMember(
      { organizationId: body.organizationId, email: body.email, role: body.role },
      userDb(client),
      adminDb(adminClient()),
      await smtpTransport(),
      siteUrl(),
      { name, email },
    )

    return jsonResponse(result, 200, origin, allowed)
  } catch (caught) {
    const { status, body } = errorBody(caught)

    if (!(caught instanceof HttpError)) {
      console.error('invite-member failed', caught instanceof Error ? caught.name : 'unknown')
    }

    return jsonResponse(body, status, origin, allowed)
  }
})
