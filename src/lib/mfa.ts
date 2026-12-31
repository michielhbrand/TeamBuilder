export type AssuranceLevel = 'aal1' | 'aal2'

export const STEP_UP_SECONDS = 300

export interface MfaFactor {
  id: string
  name: string
  status: 'verified' | 'unverified'
  createdAt: string
}

export type MfaStep = 'challenge' | 'setup' | null

const AUTHENTICATOR_METHODS = new Set(['totp', 'webauthn', 'phone'])

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1]

  if (!part || !/^[A-Za-z0-9_-]+$/.test(part)) {
    return null
  }

  try {
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))

    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

// When did this session last confirm an authenticator code, in seconds since the epoch? This only
// decides what the screen shows. The database reads the same claim itself and is the real check.
export function authenticatorConfirmedAt(token: string | null | undefined): number | null {
  const payload = token ? decodeJwtPayload(token) : null
  const amr = payload?.amr

  if (!Array.isArray(amr)) {
    return null
  }

  let newest: number | null = null

  for (const entry of amr) {
    if (typeof entry !== 'object' || entry === null) {
      continue
    }

    const { method, timestamp } = entry as { method?: unknown; timestamp?: unknown }

    if (
      typeof method === 'string' &&
      AUTHENTICATOR_METHODS.has(method) &&
      typeof timestamp === 'number' &&
      Number.isFinite(timestamp) &&
      timestamp > 0 &&
      (newest === null || timestamp > newest)
    ) {
      newest = timestamp
    }
  }

  return newest
}

export function isRecentlyConfirmed(
  confirmedAt: number | null,
  nowMs: number,
  maxAgeSeconds = STEP_UP_SECONDS,
): boolean {
  if (confirmedAt === null) {
    return false
  }

  const age = nowMs / 1000 - confirmedAt

  return age >= -60 && age <= maxAgeSeconds
}

export function parseCode(input: string): string | null {
  const compact = input.replace(/[\s-]/g, '')

  return /^\d{6}$/.test(compact) ? compact : null
}

export function mfaStepFor(input: {
  currentLevel: AssuranceLevel | null
  nextLevel: AssuranceLevel | null
  required: boolean
}): MfaStep {
  if (input.currentLevel === null || input.nextLevel === null) {
    return null
  }

  if (input.nextLevel === 'aal2' && input.currentLevel !== 'aal2') {
    return 'challenge'
  }

  if (input.required && input.nextLevel !== 'aal2') {
    return 'setup'
  }

  return null
}

export function friendlyMfaError(message: string): string {
  const normalized = message.toLowerCase()

  if (normalized.includes('invalid totp') || normalized.includes('invalid code')) {
    return 'That code is not correct. Check the newest code in your authenticator app.'
  }

  if (normalized.includes('rate limit') || normalized.includes('too many')) {
    return 'Too many attempts. Wait a minute and try again.'
  }

  if (normalized.includes('expired')) {
    return 'That code expired. Enter the newest code from your authenticator app.'
  }

  if (normalized.includes('failed to fetch') || normalized.includes('network')) {
    return 'Could not reach the server. Check your connection and try again.'
  }

  if (normalized.includes('aal2') || normalized.includes('assurance')) {
    return 'Confirm with your authenticator app to continue.'
  }

  if (normalized.includes('not found')) {
    return 'That authenticator was not found. Refresh the page and try again.'
  }

  return 'The authenticator step could not be completed. Try again.'
}

export function authenticatorName(now: Date): string {
  return `Authenticator ${now.toISOString().slice(0, 16).replace('T', ' ')}`
}

// The login service returns the QR code as SVG text, and the client wraps it in an unencoded data
// address. Re-encode it so characters such as # cannot cut the image short, and refuse anything that
// is not an SVG image (the image is shown through <img>, where scripts never run, but a value from
// an unexpected source is not shown at all).
export function qrImageSource(value: string | null | undefined): string {
  const prefix = /^data:image\/svg\+xml(?:;[a-z0-9-]+=?[a-z0-9-]*)*,/i.exec(value ?? '')

  if (!value || !prefix) {
    return ''
  }

  let payload = value.slice(prefix[0].length)

  try {
    payload = /%3C|%3c/.test(payload) ? decodeURIComponent(payload) : payload
  } catch {
    return ''
  }

  if (
    !/<svg[\s>]/i.test(payload) ||
    /<script|<foreignObject|\son[a-z]+\s*=|javascript:/i.test(payload)
  ) {
    return ''
  }

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(payload)}`
}
