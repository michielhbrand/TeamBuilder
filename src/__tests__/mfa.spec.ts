import { describe, expect, it } from 'vitest'
import {
  STEP_UP_SECONDS,
  authenticatorConfirmedAt,
  authenticatorName,
  decodeJwtPayload,
  friendlyMfaError,
  isRecentlyConfirmed,
  mfaStepFor,
  parseCode,
  qrImageSource,
} from '@/lib/mfa'

function token(payload: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  const body = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

  return `header.${body}.signature`
}

describe('decodeJwtPayload', () => {
  it('reads the payload of a token', () => {
    expect(decodeJwtPayload(token({ aal: 'aal2' }))).toEqual({ aal: 'aal2' })
  })

  it('handles url-safe base64 and non-ascii text', () => {
    expect(decodeJwtPayload(token({ name: 'Zoë ??>' }))).toEqual({ name: 'Zoë ??>' })
  })

  it.each([
    ['an empty string', ''],
    ['no payload part', 'abc'],
    ['an empty payload', 'a..c'],
    ['characters outside base64url', 'a.b$c.d'],
    ['a payload that is not json', `a.${btoa('nope')}.c`],
    ['a payload that is an array', token([1, 2])],
    ['a payload that is null', token(null)],
    ['a payload that is a string', token('x')],
  ])('returns null for %s', (_label, value) => {
    expect(decodeJwtPayload(value)).toBeNull()
  })
})

describe('authenticatorConfirmedAt', () => {
  it('returns the newest authenticator timestamp', () => {
    const value = token({
      amr: [
        { method: 'password', timestamp: 5000 },
        { method: 'totp', timestamp: 1000 },
        { method: 'totp', timestamp: 2000 },
      ],
    })

    expect(authenticatorConfirmedAt(value)).toBe(2000)
  })

  it('ignores password sign-ins and unknown methods', () => {
    const value = token({
      amr: [
        { method: 'password', timestamp: 5000 },
        { method: 'oauth', timestamp: 6000 },
      ],
    })

    expect(authenticatorConfirmedAt(value)).toBeNull()
  })

  it.each([
    ['no token', null],
    ['an undefined token', undefined],
    ['a broken token', 'x'],
    ['no amr claim', token({ aal: 'aal2' })],
    ['an amr claim that is not an array', token({ amr: 'totp' })],
    ['entries that are not objects', token({ amr: ['totp', null, 3] })],
    ['a string timestamp', token({ amr: [{ method: 'totp', timestamp: '1000' }] })],
    ['a negative timestamp', token({ amr: [{ method: 'totp', timestamp: -1 }] })],
    ['a zero timestamp', token({ amr: [{ method: 'totp', timestamp: 0 }] })],
  ])('returns null for %s', (_label, value) => {
    expect(authenticatorConfirmedAt(value)).toBeNull()
  })

  it('accepts the other authenticator methods', () => {
    expect(authenticatorConfirmedAt(token({ amr: [{ method: 'webauthn', timestamp: 7 }] }))).toBe(7)
    expect(authenticatorConfirmedAt(token({ amr: [{ method: 'phone', timestamp: 8 }] }))).toBe(8)
  })
})

describe('isRecentlyConfirmed', () => {
  const now = 1_000_000_000

  it('accepts a confirmation inside the window', () => {
    expect(isRecentlyConfirmed(now / 1000 - 60, now)).toBe(true)
    expect(isRecentlyConfirmed(now / 1000 - STEP_UP_SECONDS, now)).toBe(true)
  })

  it('refuses a stale confirmation', () => {
    expect(isRecentlyConfirmed(now / 1000 - STEP_UP_SECONDS - 1, now)).toBe(false)
  })

  it('refuses a missing confirmation', () => {
    expect(isRecentlyConfirmed(null, now)).toBe(false)
  })

  it('tolerates small clock differences but not a timestamp far in the future', () => {
    expect(isRecentlyConfirmed(now / 1000 + 30, now)).toBe(true)
    expect(isRecentlyConfirmed(now / 1000 + 3600, now)).toBe(false)
  })
})

describe('parseCode', () => {
  it.each([
    ['123456', '123456'],
    [' 123 456 ', '123456'],
    ['123-456', '123456'],
    ['\t123456\n', '123456'],
  ])('accepts %j', (input, expected) => {
    expect(parseCode(input)).toBe(expected)
  })

  it.each(['', '12345', '1234567', 'abcdef', '12345a', '١٢٣٤٥٦', '12 34 5', '１２３４５６'])(
    'rejects %j',
    (input) => {
      expect(parseCode(input)).toBeNull()
    },
  )
})

describe('mfaStepFor', () => {
  it('asks for the code when the account has an authenticator and the session has not used it', () => {
    expect(mfaStepFor({ currentLevel: 'aal1', nextLevel: 'aal2', required: false })).toBe(
      'challenge',
    )
    expect(mfaStepFor({ currentLevel: 'aal1', nextLevel: 'aal2', required: true })).toBe(
      'challenge',
    )
  })

  it('needs nothing once the session is at aal2', () => {
    expect(mfaStepFor({ currentLevel: 'aal2', nextLevel: 'aal2', required: true })).toBeNull()
  })

  it('sends accounts without an authenticator to setup only when it is required', () => {
    expect(mfaStepFor({ currentLevel: 'aal1', nextLevel: 'aal1', required: true })).toBe('setup')
    expect(mfaStepFor({ currentLevel: 'aal1', nextLevel: 'aal1', required: false })).toBeNull()
  })

  it('does nothing while the state is unknown', () => {
    expect(mfaStepFor({ currentLevel: null, nextLevel: 'aal2', required: true })).toBeNull()
    expect(mfaStepFor({ currentLevel: 'aal1', nextLevel: null, required: true })).toBeNull()
  })
})

describe('friendlyMfaError', () => {
  it.each([
    ['Invalid TOTP code entered', 'not correct'],
    ['invalid code', 'not correct'],
    ['Too many requests', 'Too many attempts'],
    ['rate limit exceeded', 'Too many attempts'],
    ['Code has expired', 'expired'],
    ['Failed to fetch', 'Could not reach'],
    ['AAL2 required', 'authenticator'],
    ['Factor not found', 'not found'],
  ])('explains %j', (message, fragment) => {
    expect(friendlyMfaError(message)).toContain(fragment)
  })

  it('never repeats an unknown provider message', () => {
    expect(friendlyMfaError('relation "auth.mfa_factors" does not exist')).toBe(
      'The authenticator step could not be completed. Try again.',
    )
  })
})

describe('authenticatorName', () => {
  it('gives each enrolment a distinct, readable name', () => {
    expect(authenticatorName(new Date('2026-12-29T10:15:59Z'))).toBe(
      'Authenticator 2026-12-29 10:15',
    )
  })
})

describe('qrImageSource', () => {
  const svg =
    '<?xml version="1.0"?>\n<svg width="10" height="10"><rect fill="#000000" width="5" height="5"/></svg>'

  it('re-encodes the unencoded data address the client builds', () => {
    const result = qrImageSource(`data:image/svg+xml;utf-8,${svg}`)

    expect(result.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    expect(result).not.toContain('#000000')
    expect(result).toContain('%23000000')
    expect(decodeURIComponent(result.split(',')[1] ?? '')).toBe(svg)
  })

  it('accepts an address that is already encoded, without encoding it twice', () => {
    const result = qrImageSource(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)

    expect(decodeURIComponent(result.split(',')[1] ?? '')).toBe(svg)
  })

  it.each([
    ['nothing', null],
    ['an empty string', ''],
    ['a web address', 'https://evil.example/qr.svg'],
    ['a script address', 'javascript:alert(1)'],
    ['a png data address', 'data:image/png;base64,AAAA'],
    ['an html data address', 'data:text/html,<script>alert(1)</script>'],
    ['an svg address without an svg element', 'data:image/svg+xml;utf-8,<html></html>'],
    ['an svg with a script', 'data:image/svg+xml;utf-8,<svg><script>alert(1)</script></svg>'],
    ['an svg with a foreignObject', 'data:image/svg+xml;utf-8,<svg><foreignObject/></svg>'],
    ['an svg with an event handler', 'data:image/svg+xml;utf-8,<svg onload="alert(1)"></svg>'],
    [
      'an svg with a javascript address',
      'data:image/svg+xml;utf-8,<svg><a href="javascript:x"/></svg>',
    ],
    ['a broken percent escape', 'data:image/svg+xml,%3Csvg%E0%A4%A'],
  ])('refuses %s', (_label, value) => {
    expect(qrImageSource(value as string | null)).toBe('')
  })
})
