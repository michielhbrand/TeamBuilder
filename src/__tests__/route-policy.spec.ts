import { describe, expect, it } from 'vitest'
import { decideRoute, type GuardInput } from '@/lib/route-policy'

const base: GuardInput = {
  routeName: 'overview',
  requiresAuth: true,
  fullPath: '/overview',
  redirectParam: undefined,
  isAuthenticated: true,
  passwordSetupRequired: false,
  mfaStep: null,
  hasOrganization: true,
}

function decide(overrides: Partial<GuardInput>) {
  return decideRoute({ ...base, ...overrides })
}

describe('decideRoute: signed out', () => {
  it('sends protected routes to the login with the way back', () => {
    expect(decide({ isAuthenticated: false, fullPath: '/boards/1' })).toEqual({
      name: 'login',
      query: { redirect: '/boards/1' },
    })
  })

  it('lets public routes through', () => {
    for (const routeName of ['login', 'forgot-password', 'set-password']) {
      expect(decide({ routeName, requiresAuth: false, isAuthenticated: false })).toBe(true)
    }
  })

  it('sends a pending invite or recovery to password setup instead of the login', () => {
    expect(
      decide({
        routeName: 'login',
        requiresAuth: false,
        isAuthenticated: false,
        passwordSetupRequired: true,
      }),
    ).toEqual({ name: 'set-password' })
  })
})

describe('decideRoute: signed in, no second factor involved', () => {
  it('lets a member of an organization through', () => {
    expect(decide({})).toBe(true)
  })

  it('keeps people away from the login pages', () => {
    expect(decide({ routeName: 'login', requiresAuth: false })).toEqual({ name: 'overview' })
    expect(decide({ routeName: 'forgot-password', requiresAuth: false })).toEqual({
      name: 'overview',
    })
    expect(decide({ routeName: 'login', requiresAuth: false, hasOrganization: false })).toEqual({
      name: 'no-organization',
    })
  })

  it('sends people without an organization to the explanation page, and only there', () => {
    expect(decide({ hasOrganization: false })).toEqual({ name: 'no-organization' })
    expect(decide({ routeName: 'no-organization', hasOrganization: false })).toBe(true)
    expect(decide({ routeName: 'no-organization' })).toEqual({ name: 'overview' })
  })

  it('lets people without an organization reach invitations and create-organization, and nothing else', () => {
    for (const routeName of ['invitations', 'create-organization']) {
      expect(decide({ routeName, hasOrganization: false })).toBe(true)
    }

    for (const routeName of ['members', 'organization', 'boards', 'overview', 'account']) {
      expect(decide({ routeName, hasOrganization: false })).toEqual({ name: 'no-organization' })
    }
  })

  it('lets people with an organization reach invitations and create-organization too', () => {
    for (const routeName of ['invitations', 'create-organization', 'members', 'organization']) {
      expect(decide({ routeName })).toBe(true)
    }
  })

  it('treats an organization that has not loaded yet as none', () => {
    expect(decide({ hasOrganization: null })).toEqual({ name: 'no-organization' })
  })

  it('lets the password page through whenever the person is signed in', () => {
    expect(decide({ routeName: 'set-password', requiresAuth: false })).toBe(true)
  })
})

describe('decideRoute: second factor', () => {
  it('asks for the code before any organization page', () => {
    for (const routeName of ['overview', 'boards', 'board', 'account', 'no-organization']) {
      expect(decide({ routeName, mfaStep: 'challenge', fullPath: `/${routeName}` })).toEqual({
        name: 'mfa-challenge',
        query: { redirect: `/${routeName}` },
      })
    }
  })

  it('asks for the code even before the login redirect, so the login page cannot be used to skip it', () => {
    expect(
      decide({ routeName: 'login', requiresAuth: false, mfaStep: 'challenge', fullPath: '/' }),
    ).toEqual({
      name: 'mfa-challenge',
      query: { redirect: '/' },
    })
  })

  it('does not ask for the code twice', () => {
    expect(decide({ routeName: 'mfa-challenge', mfaStep: 'challenge' })).toBe(true)
  })

  it('leaves the challenge page once the code is confirmed, going only to a safe destination', () => {
    expect(decide({ routeName: 'mfa-challenge', redirectParam: '/boards' })).toEqual({
      path: '/boards',
    })
    expect(decide({ routeName: 'mfa-challenge', redirectParam: 'https://evil.example' })).toEqual({
      path: '/overview',
    })
    expect(decide({ routeName: 'mfa-challenge', redirectParam: '//evil.example' })).toEqual({
      path: '/overview',
    })
  })

  it('lets a person with no organization pass the challenge page too', () => {
    expect(decide({ routeName: 'mfa-challenge', hasOrganization: false })).toEqual({
      path: '/overview',
    })
  })

  it('sends people who must add an authenticator to setup, from every page', () => {
    for (const routeName of ['overview', 'boards', 'account', 'login', 'no-organization']) {
      expect(decide({ routeName, mfaStep: 'setup', requiresAuth: routeName !== 'login' })).toEqual({
        name: 'mfa-setup',
      })
    }

    expect(decide({ routeName: 'mfa-setup', mfaStep: 'setup' })).toBe(true)
  })

  it('lets the password page through during setup, so an invite can finish password choice first', () => {
    expect(decide({ routeName: 'set-password', requiresAuth: false, mfaStep: 'setup' })).toBe(true)
  })

  it('still asks for the code on the password page when the account has an authenticator', () => {
    expect(
      decide({ routeName: 'set-password', requiresAuth: false, mfaStep: 'challenge' }),
    ).toEqual({
      name: 'mfa-challenge',
      query: { redirect: '/overview' },
    })
  })

  it('lets people who already have an authenticator open the setup page to add another', () => {
    expect(decide({ routeName: 'mfa-setup', mfaStep: null })).toBe(true)
  })

  it('never reaches an organization decision while a second factor is pending', () => {
    for (const hasOrganization of [true, false, null]) {
      expect(decide({ mfaStep: 'challenge', hasOrganization })).toMatchObject({
        name: 'mfa-challenge',
      })
      expect(decide({ mfaStep: 'setup', hasOrganization })).toEqual({ name: 'mfa-setup' })
    }
  })
})
