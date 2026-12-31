// Errors from the organization functions. The database and the Edge Functions already return short,
// plain messages for the rules a person can fix (a duplicate name, a member already added), so those
// are shown as they are. Everything else becomes a generic sentence: nothing from the database engine
// or the provider ever reaches the screen.

export class OrgActionError extends Error {
  readonly stepUp: boolean

  constructor(message: string, stepUp = false) {
    super(message)
    this.name = 'OrgActionError'
    this.stepUp = stepUp
  }
}

interface ErrorLike {
  code?: string | null
  message?: string | null
  hint?: string | null
  status?: number | null
}

const GENERIC = 'That did not work. Try again in a moment.'

const KNOWN_MESSAGES = new Set([
  'You already belong to an organization with this name',
  'This organization name is not available',
  'The organization name must be 2 to 80 characters',
  'This person is already a member',
  'Enter a valid e-mail address',
  'You are not allowed to create an organization',
  'You cannot change your own role',
  'Choose admin or member',
  'The owner cannot leave. Transfer ownership or delete the organization.',
  'The owner role changes only by transferring ownership',
  'The owner cannot be removed',
  'Type the exact organization name to confirm',
  'Ownership can only be transferred to an admin of this organization',
  'The new owner must set up an authenticator first',
  'Ownership transfer is no longer valid',
  'Only the owner can do this',
  'You do not have permission to change this organization',
  'Too many requests. Try again later.',
])

export function isStepUpHint(hint: unknown): boolean {
  return hint === 'step_up_required' || hint === 'mfa_required'
}

export function toOrgError(error: ErrorLike): OrgActionError {
  const message = typeof error.message === 'string' ? error.message : ''

  if (isStepUpHint(error.hint) || /confirm with your authenticator/i.test(message)) {
    return new OrgActionError('Confirm with your authenticator to continue.', true)
  }

  if (error.code === 'PT429' || error.status === 429) {
    return new OrgActionError('Too many requests. Try again later.')
  }

  if (error.code === '28000' || error.status === 401) {
    return new OrgActionError('Sign in again to continue.')
  }

  if (/not found/i.test(message) && (error.code === 'P0001' || error.status === 404)) {
    return new OrgActionError(
      'That could not be found. It may have changed. Refresh and try again.',
    )
  }

  if (KNOWN_MESSAGES.has(message)) {
    return new OrgActionError(message)
  }

  return new OrgActionError(GENERIC)
}
