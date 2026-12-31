import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { Assurance } from '@/lib/mfa-api'
import type { MfaFactor } from '@/lib/mfa'
import type { Organization } from '@/types/organization'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<unknown>>(),
  onAuthStateChange: vi.fn<() => unknown>(),
  fetchAssurance: vi.fn<() => Promise<Assurance>>(),
  fetchFactors: vi.fn<() => Promise<MfaFactor[]>>(),
  fetchMfaRequired: vi.fn<() => Promise<boolean>>(),
  fetchMemberships: vi.fn<() => Promise<Organization[]>>(),
  claimInvitations: vi.fn<() => Promise<unknown[]>>(),
  boardsInitialize: vi.fn<() => Promise<void>>(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: mocks.getSession, onAuthStateChange: mocks.onAuthStateChange },
  },
}))
vi.mock('@/lib/mfa-api', () => ({
  fetchAssurance: mocks.fetchAssurance,
  fetchFactors: mocks.fetchFactors,
  fetchMfaRequired: mocks.fetchMfaRequired,
  enrollTotp: vi.fn<() => Promise<unknown>>(),
  verifyCode: vi.fn<() => Promise<void>>(),
  removeFactor: vi.fn<() => Promise<void>>(),
}))
vi.mock('@/lib/organizations-api', () => ({
  fetchMemberships: mocks.fetchMemberships,
  claimInvitations: mocks.claimInvitations,
}))
vi.mock('@/stores/boards', () => ({
  useBoardsStore: () => ({ initialize: mocks.boardsInitialize, reset: vi.fn<() => void>() }),
}))

import router from '@/router'
import { useAuthStore } from '@/stores/auth'
import { useMfaStore } from '@/stores/mfa'

const session = { user: { id: 'u1', email: 'a@example.com' }, access_token: 'x' }
const org: Organization = { id: 'org-1', name: 'Acme', role: 'owner' }
const factor: MfaFactor = { id: 'f1', name: 'Phone', status: 'verified', createdAt: '2026-12-01' }

async function signedIn(options: {
  current: 'aal1' | 'aal2'
  next: 'aal1' | 'aal2'
  required: boolean
  factors: MfaFactor[]
  organizations?: Organization[]
}) {
  mocks.getSession.mockResolvedValue({ data: { session }, error: null })
  mocks.fetchAssurance.mockResolvedValue({ currentLevel: options.current, nextLevel: options.next })
  mocks.fetchFactors.mockResolvedValue(options.factors)
  mocks.fetchMfaRequired.mockResolvedValue(options.required)
  mocks.fetchMemberships.mockResolvedValue(options.organizations ?? [org])
  await useAuthStore().initialize()
}

async function go(path: string): Promise<string> {
  await router.push(path).catch(() => undefined)

  return router.currentRoute.value.fullPath
}

// The first navigation lazily imports route components, which is slow while every other spec file
// is being transformed at the same time.
describe('router guard with real stores', { timeout: 30_000 }, () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    window.localStorage.clear()
    mocks.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn<() => void>() } },
    })
    mocks.boardsInitialize.mockResolvedValue(undefined)
    mocks.claimInvitations.mockResolvedValue([])
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null })
    await router.replace('/').catch(() => undefined)
    await router.isReady()
  })

  it('sends a signed-out visitor from a protected page to the login, remembering the page', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null })
    await useAuthStore().initialize()

    expect(await go('/boards')).toBe('/?redirect=/boards')
    expect(mocks.fetchMemberships).not.toHaveBeenCalled()
    expect(mocks.fetchAssurance).not.toHaveBeenCalled()
  })

  it('opens the workspace for a signed-in member when no second factor is involved', async () => {
    await signedIn({ current: 'aal1', next: 'aal1', required: false, factors: [] })

    expect(await go('/boards')).toBe('/boards')
    expect(mocks.boardsInitialize).toHaveBeenCalledOnce()
  })

  it('asks for the code before loading anything from the organization', async () => {
    await signedIn({ current: 'aal1', next: 'aal2', required: true, factors: [factor] })

    expect(await go('/boards')).toBe('/mfa-challenge?redirect=/boards')
    expect(mocks.fetchMemberships).not.toHaveBeenCalled()
    expect(mocks.boardsInitialize).not.toHaveBeenCalled()
  })

  it('does the same from the entry pages, so the login page cannot be used to skip it', async () => {
    await signedIn({ current: 'aal1', next: 'aal2', required: true, factors: [factor] })

    expect((await go('/forgot-password')).startsWith('/mfa-challenge')).toBe(true)
    expect(mocks.fetchMemberships).not.toHaveBeenCalled()
  })

  it('lets the person through once the session reaches the higher level', async () => {
    await signedIn({ current: 'aal1', next: 'aal2', required: true, factors: [factor] })
    await go('/boards')
    mocks.fetchAssurance.mockResolvedValue({ currentLevel: 'aal2', nextLevel: 'aal2' })
    await useMfaStore().refresh()

    expect(await go('/boards')).toBe('/boards')
    expect(mocks.boardsInitialize).toHaveBeenCalledOnce()
  })

  it('sends a person without an authenticator to setup when it is required, from every page', async () => {
    await signedIn({ current: 'aal1', next: 'aal1', required: true, factors: [] })

    for (const path of ['/overview', '/boards', '/account']) {
      expect(await go(path)).toBe('/mfa-setup')
    }

    expect(mocks.fetchMemberships).not.toHaveBeenCalled()
    expect(mocks.boardsInitialize).not.toHaveBeenCalled()
  })

  it('makes a newly invited person enrol an authenticator before joining anything', async () => {
    mocks.claimInvitations.mockResolvedValue([{ id: 'org-1', name: 'Acme', role: 'member' }])
    await signedIn({
      current: 'aal1',
      next: 'aal1',
      required: true,
      factors: [],
      organizations: [],
    })

    for (const path of ['/overview', '/boards', '/invitations', '/no-organization']) {
      expect(await go(path)).toBe('/mfa-setup')
    }

    expect(mocks.claimInvitations).not.toHaveBeenCalled()
    expect(mocks.fetchMemberships).not.toHaveBeenCalled()

    mocks.fetchAssurance.mockResolvedValue({ currentLevel: 'aal2', nextLevel: 'aal2' })
    mocks.fetchFactors.mockResolvedValue([factor])
    mocks.fetchMemberships.mockResolvedValue([org])
    await useMfaStore().refresh()

    expect(await go('/overview')).toBe('/overview')
    expect(mocks.claimInvitations).toHaveBeenCalledOnce()
    expect(mocks.claimInvitations.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.fetchMemberships.mock.invocationCallOrder[0]!,
    )
  })

  it('also asks a new person for the code before joining when they already have an authenticator', async () => {
    await signedIn({
      current: 'aal1',
      next: 'aal2',
      required: true,
      factors: [factor],
      organizations: [],
    })

    expect(await go('/overview')).toBe('/mfa-challenge?redirect=/overview')
    expect(mocks.claimInvitations).not.toHaveBeenCalled()
  })

  it('leaves people alone when MFA is not required and they have no authenticator', async () => {
    await signedIn({ current: 'aal1', next: 'aal1', required: false, factors: [] })

    expect(await go('/account')).toBe('/account')
    expect(await go('/mfa-setup')).toBe('/mfa-setup')
  })

  it('treats a failed requirement lookup as required', async () => {
    await signedIn({ current: 'aal1', next: 'aal1', required: false, factors: [] })
    mocks.fetchMfaRequired.mockRejectedValue(new Error('rpc failed'))
    await useMfaStore().refresh()

    expect(await go('/overview')).toBe('/mfa-setup')
  })

  it('sends people with no organization to the explanation page after the second factor', async () => {
    await signedIn({
      current: 'aal2',
      next: 'aal2',
      required: true,
      factors: [factor],
      organizations: [],
    })

    expect(await go('/overview')).toBe('/no-organization')
    expect(mocks.boardsInitialize).not.toHaveBeenCalled()
  })

  it('never follows a redirect to another site after the challenge', async () => {
    await signedIn({ current: 'aal2', next: 'aal2', required: true, factors: [factor] })

    expect(await go('/mfa-challenge?redirect=https://evil.example/')).toBe('/overview')
    expect(await go('/mfa-challenge?redirect=//evil.example')).toBe('/overview')
    expect(await go('/mfa-challenge?redirect=/boards')).toBe('/boards')
  })

  it('does not load the workspace for the password page', async () => {
    await signedIn({ current: 'aal1', next: 'aal1', required: false, factors: [] })

    expect(await go('/set-password')).toBe('/set-password')
    expect(mocks.boardsInitialize).not.toHaveBeenCalled()
  })
})
