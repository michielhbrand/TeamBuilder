export class HttpError extends Error {
  status: number
  code: string | undefined

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

export interface RpcError {
  code?: string | null
  message?: string | null
  hint?: string | null
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

export const HOSTED_ORIGINS = ['https://michielhbrand.github.io']

export const LOCAL_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
]

export function defaultOrigins(supabaseUrl: string | undefined): string[] {
  const local = typeof supabaseUrl === 'string' && supabaseUrl.trim().startsWith('http://')

  return local ? [...HOSTED_ORIGINS, ...LOCAL_ORIGINS] : [...HOSTED_ORIGINS]
}

export function parseAllowedOrigins(raw: string | undefined, fallback: string[]): Set<string> {
  const configured = (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => /^https?:\/\/[^\s/]+$/.test(item))

  return new Set([...fallback, ...configured])
}

export function corsHeaders(origin: string | null, allowed: Set<string>): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }

  if (origin && allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
  }

  return headers
}

export function jsonResponse(
  body: unknown,
  status: number,
  origin: string | null,
  allowed: Set<string>,
): Response {
  // A 204 (the answer to a browser preflight) must not carry a body, or the runtime throws and the
  // browser sees a failed preflight with no CORS headers.
  if (body === null || status === 204) {
    return new Response(null, {
      status,
      headers: { ...corsHeaders(origin, allowed), 'Cache-Control': 'no-store' },
    })
  }

  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(origin, allowed),
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json',
    },
  })
}

export function errorBody(error: unknown): { status: number; body: Record<string, unknown> } {
  if (error instanceof HttpError) {
    return {
      status: error.status,
      body: error.code ? { error: error.message, code: error.code } : { error: error.message },
    }
  }

  return { status: 500, body: { error: 'The request could not be completed.' } }
}

export async function readJsonBody(
  request: Request,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get('content-length') ?? '0')

  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpError(413, 'The request is too large.')
  }

  const text = await request.text()

  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new HttpError(413, 'The request is too large.')
  }

  let parsed: unknown

  try {
    parsed = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'The request body must be JSON.')
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'The request body must be a JSON object.')
  }

  return parsed as Record<string, unknown>
}

const OWN_PERMISSION_MESSAGE =
  /^(You do not have permission to change this organization|Only the owner can do this)$/

export function mapRpcError(error: RpcError): HttpError {
  const message = typeof error.message === 'string' ? error.message : ''
  const hint =
    error.hint === 'step_up_required' || error.hint === 'mfa_required' ? error.hint : undefined

  switch (error.code) {
    case '42501':
      if (hint) {
        return new HttpError(403, 'Confirm with your authenticator to continue.', hint)
      }

      return new HttpError(
        403,
        OWN_PERMISSION_MESSAGE.test(message) ? message : 'You do not have permission to do this.',
      )
    case 'PT429':
      return new HttpError(429, 'Too many requests. Try again later.')
    case '28000':
      return new HttpError(401, 'Sign in to continue.')
    case 'P0001':
      return /not found/i.test(message)
        ? new HttpError(404, 'Not found.')
        : new HttpError(400, 'The request could not be completed.')
    case '22023':
      return new HttpError(400, message || 'The request is not valid.')
    case '23505':
      return new HttpError(409, message || 'This already exists.')
    default:
      return new HttpError(500, 'The request could not be completed.')
  }
}

export function timingSafeEqual(left: string, right: string): boolean {
  const encoder = new TextEncoder()
  const a = encoder.encode(left)
  const b = encoder.encode(right)
  let difference = a.length ^ b.length

  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0)
  }

  return difference === 0
}

export function bearerOnly(header: string | null): string | null {
  if (!header) {
    return null
  }

  return /^Bearer [A-Za-z0-9._~+/=-]{20,4096}$/.test(header) ? header : null
}
