export type BreachResult = 'breached' | 'clear' | 'unknown'

const RANGE_URL = 'https://api.pwnedpasswords.com/range/'

export async function sha1Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-1', new TextEncoder().encode(value))

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
}

export function breachCount(body: string, suffix: string): number {
  for (const line of body.split(/\r?\n/)) {
    const [candidate, count] = line.trim().split(':')

    if (candidate?.toUpperCase() === suffix) {
      return Number(count) || 0
    }
  }

  return 0
}

// k-anonymity: only the first five characters of the SHA-1 hash leave the browser, never the
// password and never the full hash. The answer is advisory (the server never sees it), so any
// failure returns "unknown" and does not block the user.
export async function checkBreached(
  password: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  timeoutMs = 4000,
): Promise<BreachResult> {
  try {
    const hash = await sha1Hex(password)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const response = await fetchImpl(`${RANGE_URL}${hash.slice(0, 5)}`, {
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })

      if (!response.ok) {
        return 'unknown'
      }

      return breachCount(await response.text(), hash.slice(5)) > 0 ? 'breached' : 'clear'
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return 'unknown'
  }
}
