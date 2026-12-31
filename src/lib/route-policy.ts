// Only paths inside the app may be used as a post-login destination. Anything else (another site, a
// protocol-relative address, a path with a scheme or a backslash) falls back to the default.
export function safeRedirect(value: unknown, fallback = '/overview'): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) {
    return fallback
  }

  const hasControlCharacter = [...value].some((char) => char.charCodeAt(0) < 32)

  if (
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    hasControlCharacter
  ) {
    return fallback
  }

  if (/^\/[a-z][a-z0-9+.-]*:/i.test(value)) {
    return fallback
  }

  return value
}

// Pages a signed-in person can open before they belong to any organization: the explanation page,
// their invitations, and creating their first organization (when an operator allowed it).
const WITHOUT_ORGANIZATION = new Set(['no-organization', 'invitations', 'create-organization'])

export interface GuardInput {
  routeName: string
  requiresAuth: boolean
  fullPath: string
  redirectParam: unknown
  isAuthenticated: boolean
  passwordSetupRequired: boolean
  mfaStep: 'challenge' | 'setup' | null
  // null while the organizations have not been loaded (they are only loaded once MFA is settled).
  hasOrganization: boolean | null
}

export type RouteDecision =
  true | { name: string; query?: Record<string, string> } | { path: string }

// The order matters: sign in, then the second factor, then the organization. A person who must
// confirm an authenticator never reaches an organization page, and a person who has not set a
// password yet (invite) sets it before being asked to add an authenticator.
export function decideRoute(input: GuardInput): RouteDecision {
  const isEntryRoute = input.routeName === 'login' || input.routeName === 'forgot-password'

  if (input.requiresAuth && !input.isAuthenticated) {
    return { name: 'login', query: { redirect: input.fullPath } }
  }

  if (isEntryRoute && input.passwordSetupRequired) {
    return { name: 'set-password' }
  }

  if (!input.isAuthenticated) {
    return true
  }

  if (input.routeName === 'set-password') {
    return input.mfaStep === 'challenge'
      ? { name: 'mfa-challenge', query: { redirect: input.fullPath } }
      : true
  }

  if (input.routeName === 'mfa-challenge') {
    return input.mfaStep === 'challenge' ? true : { path: safeRedirect(input.redirectParam) }
  }

  if (input.mfaStep === 'challenge') {
    return { name: 'mfa-challenge', query: { redirect: input.fullPath } }
  }

  if (input.mfaStep === 'setup') {
    return input.routeName === 'mfa-setup' ? true : { name: 'mfa-setup' }
  }

  if (input.routeName === 'mfa-setup') {
    return true
  }

  const hasOrganization = input.hasOrganization === true

  if (isEntryRoute) {
    return { name: hasOrganization ? 'overview' : 'no-organization' }
  }

  if (!hasOrganization) {
    return WITHOUT_ORGANIZATION.has(input.routeName) ? true : { name: 'no-organization' }
  }

  if (input.routeName === 'no-organization') {
    return { name: 'overview' }
  }

  return true
}
