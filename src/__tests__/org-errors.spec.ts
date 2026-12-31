import { describe, expect, it } from 'vitest'
import { OrgActionError, isStepUpHint, toOrgError } from '@/lib/org-errors'
import { READ_ONLY_REASON, canWriteRole } from '@/lib/use-permissions'

describe('toOrgError', () => {
  it('asks for an authenticator code when the server says a fresh one is needed', () => {
    for (const hint of ['step_up_required', 'mfa_required']) {
      const error = toOrgError({
        code: '42501',
        hint,
        message: 'Recent authenticator confirmation is required',
      })

      expect(error).toBeInstanceOf(OrgActionError)
      expect(error.stepUp).toBe(true)
    }

    expect(
      toOrgError({ message: 'Confirm with your authenticator to continue.', status: 403 }).stepUp,
    ).toBe(true)
  })

  it('does not treat other hints as a step-up request', () => {
    expect(toOrgError({ code: '42501', hint: 'something else', message: 'x' }).stepUp).toBe(false)
    expect(isStepUpHint('step_up_required')).toBe(true)
    expect(isStepUpHint('nope')).toBe(false)
    expect(isStepUpHint(undefined)).toBe(false)
  })

  it('maps rate limits and sign-in problems', () => {
    expect(toOrgError({ code: 'PT429' }).message).toBe('Too many requests. Try again later.')
    expect(toOrgError({ status: 429 }).message).toBe('Too many requests. Try again later.')
    expect(toOrgError({ code: '28000' }).message).toBe('Sign in again to continue.')
    expect(toOrgError({ status: 401 }).message).toBe('Sign in again to continue.')
  })

  it('explains a missing item without revealing which organization exists', () => {
    expect(toOrgError({ code: 'P0001', message: 'Organization not found' }).message).toContain(
      'could not be found',
    )
    expect(toOrgError({ status: 404, message: 'Not found.' }).message).toContain(
      'could not be found',
    )
  })

  it.each([
    'You already belong to an organization with this name',
    'This organization name is not available',
    'This person is already a member',
    'You cannot change your own role',
    'The owner cannot be removed',
    'Only the owner can do this',
    'Ownership can only be transferred to an admin of this organization',
    'The new owner must set up an authenticator first',
    'Type the exact organization name to confirm',
  ])('shows the rule the person can act on: %s', (message) => {
    expect(toOrgError({ code: '22023', message }).message).toBe(message)
  })

  it.each([
    'relation "private.invitations" does not exist',
    'permission denied for table organizations',
    'duplicate key value violates unique constraint "organizations_pkey"',
    'smtp password wrong',
    '',
  ])('never shows internals: %j', (message) => {
    const result = toOrgError({ code: 'XX000', message })

    expect(result.message).toBe('That did not work. Try again in a moment.')
    expect(result.stepUp).toBe(false)
  })

  it('handles an empty error object', () => {
    expect(toOrgError({}).message).toBe('That did not work. Try again in a moment.')
  })
})

describe('canWriteRole', () => {
  it('lets owners and admins write, and nobody else', () => {
    expect(canWriteRole('owner')).toBe(true)
    expect(canWriteRole('admin')).toBe(true)
    expect(canWriteRole('member')).toBe(false)
    expect(canWriteRole(null)).toBe(false)
    expect(canWriteRole(undefined)).toBe(false)
  })

  it('gives members a plain reason', () => {
    expect(READ_ONLY_REASON).toContain('read-only')
    expect(READ_ONLY_REASON).toContain('admin')
  })
})
