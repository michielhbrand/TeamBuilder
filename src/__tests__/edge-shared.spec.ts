import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRAND_MARK_CID, BRAND_MARK_PNG_BASE64 } from '../../supabase/functions/_shared/brand'
import {
  HttpError,
  bearerOnly,
  corsHeaders,
  defaultOrigins,
  errorBody,
  isUuid,
  jsonResponse,
  mapRpcError,
  parseAllowedOrigins,
  readJsonBody,
  timingSafeEqual,
} from '../../supabase/functions/_shared/http'
import {
  escapeHtml,
  isMailable,
  inviterLabel,
  renderInvitation,
  renderNotification,
} from '../../supabase/functions/_shared/mail'

describe('http helpers', () => {
  it('validates uuids strictly', () => {
    expect(isUuid('2b000000-0000-4000-8000-000000000001')).toBe(true)
    expect(isUuid('2b000000-0000-4000-8000-00000000000g')).toBe(false)
    expect(isUuid('../2b000000-0000-4000-8000-000000000001')).toBe(false)
    expect(isUuid(undefined)).toBe(false)
  })

  it('only echoes configured origins', () => {
    const allowed = parseAllowedOrigins(
      'https://a.example, not-an-origin, https://b.example/path',
      ['http://localhost:5173'],
    )

    expect([...allowed].sort()).toEqual(['http://localhost:5173', 'https://a.example'])
    expect(corsHeaders('https://a.example', allowed)['Access-Control-Allow-Origin']).toBe(
      'https://a.example',
    )
    expect(
      corsHeaders('https://evil.example', allowed)['Access-Control-Allow-Origin'],
    ).toBeUndefined()
    expect(corsHeaders(null, allowed)['Access-Control-Allow-Origin']).toBeUndefined()
    expect(corsHeaders('https://evil.example', allowed).Vary).toBe('Origin')
  })

  it('trusts localhost origins only when the function runs against a local project', () => {
    const hosted = defaultOrigins('https://abcdefgh.supabase.co')
    const local = defaultOrigins('http://kong:8000')

    expect(hosted).toEqual(['https://michielhbrand.github.io'])
    expect(local).toContain('http://localhost:5173')
    expect(local).toContain('https://michielhbrand.github.io')
    expect(defaultOrigins(undefined)).toEqual(hosted)
    expect(defaultOrigins('')).toEqual(hosted)
  })

  it('maps database errors without leaking internals', () => {
    expect(mapRpcError({ code: '42501', message: 'secret table name' }).message).toBe(
      'You do not have permission to do this.',
    )
    expect(mapRpcError({ code: '42501', message: 'Only the owner can do this' }).message).toBe(
      'Only the owner can do this',
    )
    expect(mapRpcError({ code: '42501', hint: 'step_up_required' })).toMatchObject({
      status: 403,
      code: 'step_up_required',
    })
    expect(mapRpcError({ code: '42501', hint: 'something else' }).code).toBeUndefined()
    expect(mapRpcError({ code: 'PT429' }).status).toBe(429)
    expect(mapRpcError({ code: 'P0001', message: 'Organization not found' }).status).toBe(404)
    expect(mapRpcError({ code: 'P0001', message: 'internal detail' })).toMatchObject({
      status: 400,
      message: 'The request could not be completed.',
    })
    expect(mapRpcError({ code: '28000' }).status).toBe(401)
    expect(
      mapRpcError({ code: 'XX000', message: 'relation "private.x" does not exist' }),
    ).toMatchObject({ status: 500, message: 'The request could not be completed.' })
    expect(mapRpcError({})).toMatchObject({ status: 500 })
  })

  it('turns unknown errors into a generic 500', () => {
    expect(errorBody(new Error('stack trace with secrets'))).toEqual({
      status: 500,
      body: { error: 'The request could not be completed.' },
    })
    expect(errorBody(new HttpError(404, 'Not found.'))).toEqual({
      status: 404,
      body: { error: 'Not found.' },
    })
    expect(errorBody(new HttpError(403, 'No.', 'step_up_required')).body).toEqual({
      error: 'No.',
      code: 'step_up_required',
    })
  })

  it('reads small JSON objects only', async () => {
    const make = (body: string, headers: Record<string, string> = {}) =>
      new Request('https://example.test', { method: 'POST', body, headers })

    await expect(readJsonBody(make('{"a":1}'), 100)).resolves.toEqual({ a: 1 })
    await expect(readJsonBody(make('[1]'), 100)).rejects.toMatchObject({ status: 400 })
    await expect(readJsonBody(make('null'), 100)).rejects.toMatchObject({ status: 400 })
    await expect(readJsonBody(make('not json'), 100)).rejects.toMatchObject({ status: 400 })
    await expect(readJsonBody(make('{"a":"' + 'x'.repeat(200) + '"}'), 100)).rejects.toMatchObject({
      status: 413,
    })
    await expect(
      readJsonBody(make('{}', { 'content-length': '999999' }), 100),
    ).rejects.toMatchObject({ status: 413 })
  })

  it('answers a browser preflight with a body-less 204 that carries the CORS headers', async () => {
    const allowed = parseAllowedOrigins(undefined, ['https://app.example'])
    const response = jsonResponse(null, 204, 'https://app.example', allowed)

    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example')
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('authorization')
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST')
    expect(await response.text()).toBe('')
  })

  it('does not grant a preflight to an origin that is not allowed', () => {
    const allowed = parseAllowedOrigins(undefined, ['https://app.example'])
    const response = jsonResponse(null, 204, 'https://evil.example', allowed)

    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('still sends JSON bodies with CORS headers for real answers', async () => {
    const allowed = parseAllowedOrigins(undefined, ['https://app.example'])
    const response = jsonResponse({ ok: true }, 200, 'https://app.example', allowed)

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('application/json')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example')
    expect(await response.json()).toEqual({ ok: true })
  })

  it('compares secrets without short-circuiting on length', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true)
    expect(timingSafeEqual('abc', 'abd')).toBe(false)
    expect(timingSafeEqual('abc', 'abcd')).toBe(false)
    expect(timingSafeEqual('', 'a')).toBe(false)
  })

  it('accepts only a well-formed bearer header', () => {
    const token = 'a'.repeat(40)

    expect(bearerOnly(`Bearer ${token}`)).toBe(`Bearer ${token}`)
    expect(bearerOnly(null)).toBeNull()
    expect(bearerOnly('Basic abc')).toBeNull()
    expect(bearerOnly(`Bearer ${token} extra`)).toBeNull()
    expect(bearerOnly('Bearer short')).toBeNull()
    expect(bearerOnly(`Bearer ${token}\r\nX-Injected: 1`)).toBeNull()
  })
})

describe('mail helpers', () => {
  it('escapes HTML', () => {
    const amp = String.fromCharCode(38)
    const expected = ['lt;', 'gt;', 'quot;', 'amp;', '#39;'].map((name) => `${amp}${name}`)

    expect(escapeHtml('<>"&\'')).toBe(expected.join(''))
    expect(escapeHtml('plain text')).toBe('plain text')
  })

  it('only mails plain addresses', () => {
    expect(isMailable('a@example.com')).toBe(true)
    for (const bad of [
      'a@b',
      'a@example.com\nBcc: x@y.com',
      'a b@example.com',
      '<a@example.com>',
      'a@example.com,b@example.com',
      '',
      null,
      undefined,
    ]) {
      expect(isMailable(bad)).toBe(false)
    }
  })

  it('escapes organization names and names in the HTML body, and keeps subjects on one line', () => {
    const message = renderInvitation(
      {
        to: 'a@example.com',
        inviter: {
          name: 'Eve <script>alert(1)</script>\r\nBcc: q@q.com',
          email: 'boss@example.com',
        },
        organizationName: 'Evil <img src=x onerror=alert(1)>\r\nBcc: z@z.com',
        role: 'member',
        link: 'https://example.github.io/TeamBuilder/?token_hash=abc&type=invite',
      },
      'https://example.github.io/TeamBuilder/',
    )

    expect(message.html).not.toContain('<img src=x')
    expect(message.html).not.toContain('<script')
    expect(message.html).toContain(`${String.fromCharCode(38)}lt;img`)
    expect(message.subject).not.toMatch(/[\r\n]/)
    expect(message.text.split('\n').some((line) => line.startsWith('Bcc:'))).toBe(false)
  })

  it('shows a chosen name only next to the verified address, cleaned and shortened', () => {
    expect(inviterLabel({ name: 'Bo Boss', email: 'boss@example.com' })).toBe(
      'Bo Boss (boss@example.com)',
    )
    expect(inviterLabel({ name: null, email: 'boss@example.com' })).toBe('boss@example.com')
    expect(inviterLabel({ name: '  ', email: 'boss@example.com' })).toBe('boss@example.com')
    expect(inviterLabel({ name: 'BOSS@example.com', email: 'boss@example.com' })).toBe(
      'boss@example.com',
    )
    expect(inviterLabel({ name: 'x'.repeat(200), email: 'b@example.com' })).toBe(
      `${'x'.repeat(60)} (b@example.com)`,
    )
    expect(inviterLabel({ name: 'A\u0000B\tC', email: 'b@example.com' })).toBe(
      'A B C (b@example.com)',
    )
  })

  it('links only to an https site address, and never to another scheme', () => {
    const base = {
      to: 'a@example.com',
      inviter: { name: null, email: 'b@example.com' },
      organizationName: 'X',
      role: 'member',
    }
    const insecure = renderInvitation({ ...base, link: null }, 'javascript:alert(1)')
    const hostile = renderInvitation(
      { ...base, link: 'javascript:alert(1)' },
      'https://example.github.io/TeamBuilder/',
    )

    expect(insecure.html).not.toContain('href=')
    expect(insecure.text).not.toContain('javascript:')
    expect(hostile.html).not.toContain('javascript:')
    expect(hostile.text).not.toContain('javascript:')
  })

  it('renders a complete, well-formed invitation', () => {
    const message = renderInvitation(
      {
        to: 'a@example.com',
        inviter: { name: 'Bo Boss', email: 'boss@example.com' },
        organizationName: 'Acme',
        role: 'admin',
        link: 'https://example.github.io/TeamBuilder/?token_hash=abc&type=invite',
      },
      'https://example.github.io/TeamBuilder/',
    )

    expect(message.text).toContain('as an admin')
    expect(message.text).toContain(
      'Set up my account: https://example.github.io/TeamBuilder/?token_hash=abc&type=invite',
    )
    expect(message.html).toMatch(/^<!doctype html>/)
    expect(message.html).toContain('role="presentation"')
    expect(message.html).toContain('alt="TeamBuilder"')
    expect(message.html).not.toMatch(/<script|javascript:|onerror=/i)
    expect(message.html).not.toMatch(/https?:\/\/[^"'\s]*\.(png|jpg|gif)/)
  })

  it('embeds the logo from the file in public/', () => {
    const file = readFileSync(resolve(process.cwd(), 'public/brand-mark.png'))

    expect(BRAND_MARK_PNG_BASE64).toBe(file.toString('base64'))
    expect(BRAND_MARK_CID).toBe('teambuilder-logo')
  })

  it('renders every supported notification and ignores unknown ones', () => {
    const base = {
      notification_id: 1,
      organization_name: 'Acme',
      actor_email: 'a@example.com',
      target_email: 't@example.com',
      owner_email: 'o@example.com',
      organization_purge_after: '2027-01-08T10:00:00Z',
    }

    for (const kind of [
      'ownership_transfer_requested',
      'ownership_transferred',
      'organization_deletion_scheduled',
      'organization_deletion_reminder',
    ]) {
      const message = renderNotification(
        { ...base, notification_kind: kind },
        'https://example.github.io/TeamBuilder/',
      )

      expect(message?.to).toMatch(/@example\.com$/)
      expect(message?.subject.length).toBeGreaterThan(5)
    }

    expect(
      renderNotification({ ...base, notification_kind: 'unknown' }, 'https://x.example/'),
    ).toBeNull()
  })
})
