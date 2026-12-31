import { changeLogo } from '../_shared/flows.ts'
import { HttpError, errorBody, jsonResponse, readJsonBody } from '../_shared/http.ts'
import { MAX_SVG_BYTES } from '../_shared/svg.ts'
import { adminClient, adminDb, allowedOrigins, authenticate, userDb } from '../_shared/runtime.ts'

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
    const { client } = await authenticate(request)
    const body = await readJsonBody(request, MAX_SVG_BYTES + 1024)
    const result = await changeLogo(
      { organizationId: body.organizationId, svg: body.svg, remove: body.remove },
      userDb(client),
      adminDb(adminClient()),
    )

    return jsonResponse(result, 200, origin, allowed)
  } catch (caught) {
    const { status, body } = errorBody(caught)

    if (!(caught instanceof HttpError)) {
      console.error('organization-logo failed', caught instanceof Error ? caught.name : 'unknown')
    }

    return jsonResponse(body, status, origin, allowed)
  }
})
