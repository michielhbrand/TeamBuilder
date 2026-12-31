import { describe, expect, it, vi } from 'vitest'
import { MIN_PASSWORD_LENGTH, passwordProblems, passwordRule } from '@/lib/password-policy'
import { breachCount, checkBreached, sha1Hex } from '@/lib/password-breach'
import { safeRedirect } from '@/lib/route-policy'

describe('passwordProblems', () => {
  it('accepts a strong password', () => {
    expect(passwordProblems('Tr0ub4dor&Horse!')).toEqual([])
  })

  it('requires the minimum length', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(12)
    expect(passwordProblems('Aa1!aaaaaaa')).toEqual(['Use at least 12 characters'])
    expect(passwordProblems('Aa1!aaaaaaaa')).toEqual([])
  })

  it.each([
    ['no lowercase letter', 'ABCDEFGH1234!!', 'Add a lowercase letter'],
    ['no uppercase letter', 'abcdefgh1234!!', 'Add an uppercase letter'],
    ['no number', 'Abcdefghijkl!!', 'Add a number'],
    ['no symbol', 'Abcdefgh123456', 'Add a symbol such as ! or #'],
  ])('reports %s', (_label, value, message) => {
    expect(passwordProblems(value)).toContain(message)
  })

  it('does not count spaces as symbols', () => {
    expect(passwordProblems('Abcdefgh 12345')).toContain('Add a symbol such as ! or #')
  })

  it('refuses passwords longer than the 72 bytes the hash can use', () => {
    expect(passwordProblems('Aa1!' + 'a'.repeat(69))).toEqual(['Use at most 72 characters'])
    expect(passwordProblems('Aa1!' + 'a'.repeat(68))).toEqual([])
    expect(passwordProblems('Aa1!' + 'é'.repeat(35))).toEqual(['Use at most 72 characters'])
  })

  it('refuses a password that contains the name part of the email', () => {
    expect(passwordProblems('Michiel!2026xx', 'michiel@example.com')).toContain(
      'Do not include your email name',
    )
    expect(passwordProblems('Tr0ub4dor&Horse!', 'michiel@example.com')).toEqual([])
  })

  it('ignores very short email names, which would match by accident', () => {
    expect(passwordProblems('Tr0ub4dor&Horse!', 'al@example.com')).toEqual([])
  })
})

describe('passwordRule', () => {
  it('returns true or the first problem', () => {
    const rule = passwordRule()

    expect(rule('')).toBe('Password is required')
    expect(rule('short')).toBe('Use at least 12 characters')
    expect(rule('Tr0ub4dor&Horse!')).toBe(true)
  })

  it('reads the email lazily', () => {
    let email = ''
    const rule = passwordRule(() => email)

    expect(rule('Michiel!2026xx')).toBe(true)
    email = 'michiel@example.com'
    expect(rule('Michiel!2026xx')).toBe('Do not include your email name')
  })
})

describe('password breach check', () => {
  it('hashes with SHA-1 in upper case hex', async () => {
    expect(await sha1Hex('password')).toBe('5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8')
  })

  it('finds a suffix in a range response', () => {
    const body =
      '0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\r\n'

    expect(breachCount(body, '1E4C9B93F3F0682250B6CF8331B7EE68FD8')).toBe(3861493)
    expect(breachCount(body, '0000000000000000000000000000000000')).toBe(0)
    expect(breachCount('', 'ABC')).toBe(0)
  })

  it('sends only the first five characters of the hash', async () => {
    const secret = 'correct-horse-battery'
    const hash = await sha1Hex(secret)
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response(`${hash.slice(5)}:9`)))

    expect(await checkBreached(secret, fetchImpl)).toBe('breached')
    expect(fetchImpl).toHaveBeenCalledOnce()

    const [url, init] = fetchImpl.mock.calls[0] ?? []

    expect(url).toBe(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`)
    expect(String(url)).not.toContain(hash.slice(5, 12))
    expect(String(url)).not.toContain(secret)
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' })
  })

  it('reports a password that is not in the list as clear', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('0018A45C4D1DEF81644B54AB7F969B88D65:3')),
    )

    expect(await checkBreached('Tr0ub4dor&Horse!', fetchImpl)).toBe('clear')
  })

  it('never blocks the user when the service is unreachable or odd', async () => {
    expect(
      await checkBreached(
        'x',
        vi.fn<typeof fetch>(() => Promise.reject(new Error('offline'))),
      ),
    ).toBe('unknown')
    expect(
      await checkBreached(
        'x',
        vi.fn<typeof fetch>(() => Promise.resolve(new Response('nope', { status: 503 }))),
      ),
    ).toBe('unknown')
  })

  it('gives up after the timeout', async () => {
    const hangs = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )

    expect(await checkBreached('x', hangs, 20)).toBe('unknown')
  })
})

describe('safeRedirect', () => {
  it.each([
    ['/overview', '/overview'],
    ['/boards/abc?tab=1#top', '/boards/abc?tab=1#top'],
    ['/', '/'],
  ])('keeps %s', (input, expected) => {
    expect(safeRedirect(input)).toBe(expected)
  })

  it.each([
    ['another site', 'https://evil.example/'],
    ['a protocol-relative address', '//evil.example/x'],
    ['a backslash trick', '/\\evil.example'],
    ['a relative path', 'overview'],
    ['a scheme after the slash', '/javascript:alert(1)'],
    ['a control character', '/over\nview'],
    ['a javascript address', 'javascript:alert(1)'],
    ['an empty string', ''],
    ['a number', 7],
    ['nothing', undefined],
    ['a very long path', '/' + 'a'.repeat(600)],
    ['an array', ['/x']],
  ])('falls back for %s', (_label, input) => {
    expect(safeRedirect(input)).toBe('/overview')
  })

  it('uses the given fallback', () => {
    expect(safeRedirect('//x', '/account')).toBe('/account')
  })
})
