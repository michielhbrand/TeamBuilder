import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { Assurance, Enrollment } from '@/lib/mfa-api'
import type { MfaFactor } from '@/lib/mfa'

const mocks = vi.hoisted(() => ({
  fetchAssurance: vi.fn<() => Promise<Assurance>>(),
  fetchFactors: vi.fn<() => Promise<MfaFactor[]>>(),
  fetchMfaRequired: vi.fn<() => Promise<boolean>>(),
  enrollTotp: vi.fn<(name: string) => Promise<Enrollment>>(),
  verifyCode: vi.fn<(id: string, code: string) => Promise<void>>(),
  removeFactor: vi.fn<(id: string) => Promise<void>>(),
  getSession: vi.fn<() => Promise<{ data: { session: { access_token: string } | null } }>>(),
}))

vi.mock('@/lib/mfa-api', () => ({
  fetchAssurance: mocks.fetchAssurance,
  fetchFactors: mocks.fetchFactors,
  fetchMfaRequired: mocks.fetchMfaRequired,
  enrollTotp: mocks.enrollTotp,
  verifyCode: mocks.verifyCode,
  removeFactor: mocks.removeFactor,
}))
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: mocks.getSession } } }))

import { useMfaStore } from '@/stores/mfa'

const verified: MfaFactor = { id: 'f1', name: 'Phone', status: 'verified', createdAt: '2026-12-01' }
const second: MfaFactor = { id: 'f2', name: 'Tablet', status: 'verified', createdAt: '2026-12-02' }
const unverified: MfaFactor = {
  id: 'f9',
  name: 'Half done',
  status: 'unverified',
  createdAt: '2026-12-03',
}

function tokenWith(timestamp: number): string {
  const body = btoa(JSON.stringify({ amr: [{ method: 'totp', timestamp }] }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

  return `h.${body}.s`
}

function setup(options: {
  current?: 'aal1' | 'aal2'
  next?: 'aal1' | 'aal2'
  required?: boolean
  factors?: MfaFactor[]
}) {
  mocks.fetchAssurance.mockResolvedValue({
    currentLevel: options.current ?? 'aal1',
    nextLevel: options.next ?? 'aal1',
  })
  mocks.fetchFactors.mockResolvedValue(options.factors ?? [])
  mocks.fetchMfaRequired.mockResolvedValue(options.required ?? false)
}

describe('mfa store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.verifyCode.mockResolvedValue(undefined)
    mocks.removeFactor.mockResolvedValue(undefined)
    mocks.getSession.mockResolvedValue({ data: { session: null } })
  })

  it('loads assurance, factors, and the requirement together', async () => {
    setup({ current: 'aal1', next: 'aal2', required: true, factors: [verified] })
    const mfa = useMfaStore()

    await mfa.refresh()

    expect(mfa.loaded).toBe(true)
    expect(mfa.currentLevel).toBe('aal1')
    expect(mfa.nextLevel).toBe('aal2')
    expect(mfa.required).toBe(true)
    expect(mfa.verifiedFactors).toEqual([verified])
    expect(mfa.step).toBe('challenge')
  })

  it('asks for setup only when required and nothing is enrolled', async () => {
    setup({ required: true })
    const mfa = useMfaStore()
    await mfa.refresh()
    expect(mfa.step).toBe('setup')

    setup({ required: false })
    await mfa.refresh()
    expect(mfa.step).toBeNull()
  })

  it('treats an unreadable requirement as required, so the screen errs towards setup', async () => {
    setup({})
    mocks.fetchMfaRequired.mockRejectedValue(new Error('rpc failed'))
    const mfa = useMfaStore()

    await mfa.refresh()

    expect(mfa.required).toBe(true)
    expect(mfa.step).toBe('setup')
  })

  it('reports a failed load without leaking provider text', async () => {
    mocks.fetchAssurance.mockRejectedValue(new Error('relation "auth.mfa_factors" does not exist'))
    mocks.fetchFactors.mockResolvedValue([])
    mocks.fetchMfaRequired.mockResolvedValue(false)
    const mfa = useMfaStore()

    await mfa.refresh()

    expect(mfa.loaded).toBe(false)
    expect(mfa.error).toBe('The authenticator step could not be completed. Try again.')
  })

  it('shares one load between simultaneous callers', async () => {
    setup({})
    const mfa = useMfaStore()

    await Promise.all([mfa.refresh(), mfa.refresh(), mfa.ensureLoaded()])

    expect(mocks.fetchAssurance).toHaveBeenCalledOnce()
  })

  describe('enrolment', () => {
    it('removes abandoned attempts, then starts a new one', async () => {
      setup({ factors: [unverified] })
      mocks.enrollTotp.mockResolvedValue({
        factorId: 'new',
        qrCode: 'data:image/svg+xml;utf8,<svg/>',
        secret: 'ABC',
      })
      const mfa = useMfaStore()
      await mfa.refresh()

      expect(await mfa.startEnrollment()).toBe(true)

      expect(mocks.removeFactor).toHaveBeenCalledWith('f9')
      expect(mfa.enrollment?.factorId).toBe('new')
    })

    it('confirms with a code and clears the pending secret', async () => {
      setup({ factors: [verified] })
      mocks.enrollTotp.mockResolvedValue({ factorId: 'new', qrCode: 'q', secret: 'ABC' })
      const mfa = useMfaStore()
      await mfa.startEnrollment()

      expect(await mfa.confirmEnrollment('123 456')).toBe(true)

      expect(mocks.verifyCode).toHaveBeenCalledWith('new', '123456')
      expect(mfa.enrollment).toBeNull()
    })

    it('refuses a malformed code without calling the server', async () => {
      const mfa = useMfaStore()
      mocks.enrollTotp.mockResolvedValue({ factorId: 'new', qrCode: 'q', secret: 'ABC' })
      await mfa.startEnrollment()

      expect(await mfa.confirmEnrollment('12')).toBe(false)

      expect(mocks.verifyCode).not.toHaveBeenCalled()
      expect(mfa.error).toBe('Enter the 6 digit code from your authenticator app.')
    })

    it('keeps the pending enrolment when the code is wrong, so the person can retry', async () => {
      const mfa = useMfaStore()
      mocks.enrollTotp.mockResolvedValue({ factorId: 'new', qrCode: 'q', secret: 'ABC' })
      mocks.verifyCode.mockRejectedValue(new Error('Invalid TOTP code entered'))
      await mfa.startEnrollment()

      expect(await mfa.confirmEnrollment('123456')).toBe(false)

      expect(mfa.enrollment?.factorId).toBe('new')
      expect(mfa.error).toContain('not correct')
    })

    it('needs a started enrolment', async () => {
      const mfa = useMfaStore()

      expect(await mfa.confirmEnrollment('123456')).toBe(false)
      expect(mfa.error).toBe('Start again to get a new QR code.')
    })

    it('cancelling removes the half-finished authenticator', async () => {
      setup({})
      mocks.enrollTotp.mockResolvedValue({ factorId: 'new', qrCode: 'q', secret: 'ABC' })
      const mfa = useMfaStore()
      await mfa.startEnrollment()

      await mfa.cancelEnrollment()

      expect(mocks.removeFactor).toHaveBeenCalledWith('new')
      expect(mfa.enrollment).toBeNull()
    })

    it('reports an enrolment failure', async () => {
      mocks.enrollTotp.mockRejectedValue(new Error('Failed to fetch'))
      const mfa = useMfaStore()

      expect(await mfa.startEnrollment()).toBe(false)
      expect(mfa.error).toContain('Could not reach')
    })
  })

  describe('challenge', () => {
    it('verifies against the first verified authenticator and reloads the level', async () => {
      setup({ current: 'aal1', next: 'aal2', factors: [verified, second] })
      const mfa = useMfaStore()
      await mfa.refresh()
      setup({ current: 'aal2', next: 'aal2', factors: [verified, second] })

      expect(await mfa.challenge('654 321')).toBe(true)

      expect(mocks.verifyCode).toHaveBeenCalledWith('f1', '654321')
      expect(mfa.currentLevel).toBe('aal2')
      expect(mfa.step).toBeNull()
    })

    it('does not use an unverified authenticator', async () => {
      setup({ factors: [unverified] })
      const mfa = useMfaStore()
      await mfa.refresh()

      expect(await mfa.challenge('123456')).toBe(false)
      expect(mocks.verifyCode).not.toHaveBeenCalled()
    })

    it('keeps the session at the lower level when the code is wrong', async () => {
      setup({ current: 'aal1', next: 'aal2', factors: [verified] })
      const mfa = useMfaStore()
      await mfa.refresh()
      mocks.verifyCode.mockRejectedValue(new Error('Invalid TOTP code entered'))

      expect(await mfa.challenge('000000')).toBe(false)

      expect(mfa.currentLevel).toBe('aal1')
      expect(mfa.step).toBe('challenge')
      expect(mfa.error).toContain('not correct')
    })

    it('refuses a malformed code without calling the server', async () => {
      setup({ factors: [verified] })
      const mfa = useMfaStore()
      await mfa.refresh()

      expect(await mfa.challenge('abc')).toBe(false)
      expect(mocks.verifyCode).not.toHaveBeenCalled()
    })
  })

  describe('step-up', () => {
    it('passes straight through when MFA is not required', async () => {
      setup({ required: false, factors: [verified] })
      const mfa = useMfaStore()

      expect(await mfa.ensureFreshConfirmation()).toBe(true)
      expect(mfa.stepUpOpen).toBe(false)
    })

    it('passes straight through after a recent confirmation', async () => {
      setup({ required: true, factors: [verified], current: 'aal2', next: 'aal2' })
      mocks.getSession.mockResolvedValue({
        data: { session: { access_token: tokenWith(Math.floor(Date.now() / 1000) - 30) } },
      })
      const mfa = useMfaStore()

      expect(await mfa.ensureFreshConfirmation()).toBe(true)
      expect(mfa.stepUpOpen).toBe(false)
    })

    it('opens the prompt after a stale confirmation and resolves when the code is right', async () => {
      setup({ required: true, factors: [verified], current: 'aal2', next: 'aal2' })
      mocks.getSession.mockResolvedValue({
        data: { session: { access_token: tokenWith(Math.floor(Date.now() / 1000) - 3600) } },
      })
      const mfa = useMfaStore()

      const pending = mfa.ensureFreshConfirmation()
      await vi.waitFor(() => expect(mfa.stepUpOpen).toBe(true))

      expect(await mfa.confirmStepUp('123456')).toBe(true)
      expect(await pending).toBe(true)
      expect(mfa.stepUpOpen).toBe(false)
    })

    it('resolves false when the person cancels', async () => {
      setup({ required: true, factors: [verified], current: 'aal2', next: 'aal2' })
      const mfa = useMfaStore()

      const pending = mfa.ensureFreshConfirmation()
      await vi.waitFor(() => expect(mfa.stepUpOpen).toBe(true))
      mfa.cancelStepUp()

      expect(await pending).toBe(false)
      expect(mfa.stepUpOpen).toBe(false)
    })

    it('stays open and unresolved while the code is wrong', async () => {
      setup({ required: true, factors: [verified], current: 'aal2', next: 'aal2' })
      mocks.verifyCode.mockRejectedValue(new Error('Invalid TOTP code entered'))
      const mfa = useMfaStore()
      let settled = false
      const pending = mfa.ensureFreshConfirmation().then((value) => {
        settled = true
        return value
      })
      await vi.waitFor(() => expect(mfa.stepUpOpen).toBe(true))

      expect(await mfa.confirmStepUp('000000')).toBe(false)

      expect(mfa.stepUpOpen).toBe(true)
      expect(settled).toBe(false)
      mfa.cancelStepUp()
      expect(await pending).toBe(false)
    })

    it('a second request replaces the first, which is cancelled', async () => {
      setup({ required: true, factors: [verified], current: 'aal2', next: 'aal2' })
      const mfa = useMfaStore()

      const first = mfa.ensureFreshConfirmation()
      await vi.waitFor(() => expect(mfa.stepUpOpen).toBe(true))
      const secondRequest = mfa.ensureFreshConfirmation()
      await vi.waitFor(async () => expect(await first).toBe(false))

      mfa.cancelStepUp()
      expect(await secondRequest).toBe(false)
    })
  })

  describe('removing an authenticator', () => {
    it('refuses to remove the last one when MFA is required', async () => {
      setup({ required: true, factors: [verified], current: 'aal2', next: 'aal2' })
      const mfa = useMfaStore()
      await mfa.refresh()

      expect(await mfa.removeAuthenticator('f1')).toBe(false)

      expect(mocks.removeFactor).not.toHaveBeenCalled()
      expect(mfa.error).toContain('at least one authenticator')
    })

    it('allows removing one of two, after a fresh confirmation', async () => {
      setup({ required: true, factors: [verified, second], current: 'aal2', next: 'aal2' })
      mocks.getSession.mockResolvedValue({
        data: { session: { access_token: tokenWith(Math.floor(Date.now() / 1000) - 10) } },
      })
      const mfa = useMfaStore()
      await mfa.refresh()

      expect(await mfa.removeAuthenticator('f2')).toBe(true)
      expect(mocks.removeFactor).toHaveBeenCalledWith('f2')
    })

    it('does nothing when the confirmation is cancelled', async () => {
      setup({ required: true, factors: [verified, second], current: 'aal2', next: 'aal2' })
      const mfa = useMfaStore()
      await mfa.refresh()

      const pending = mfa.removeAuthenticator('f2')
      await vi.waitFor(() => expect(mfa.stepUpOpen).toBe(true))
      mfa.cancelStepUp()

      expect(await pending).toBe(false)
      expect(mocks.removeFactor).not.toHaveBeenCalled()
    })

    it('ignores an authenticator that does not exist', async () => {
      setup({ factors: [verified] })
      const mfa = useMfaStore()
      await mfa.refresh()

      expect(await mfa.removeAuthenticator('nope')).toBe(false)
      expect(mocks.removeFactor).not.toHaveBeenCalled()
    })

    it('allows removing the only one while MFA is not required', async () => {
      setup({ required: false, factors: [verified] })
      const mfa = useMfaStore()
      await mfa.refresh()

      expect(await mfa.removeAuthenticator('f1')).toBe(true)
    })
  })

  it('reset clears everything and cancels a waiting step-up', async () => {
    setup({ required: true, factors: [verified], current: 'aal2', next: 'aal2' })
    const mfa = useMfaStore()
    const pending = mfa.ensureFreshConfirmation()
    await vi.waitFor(() => expect(mfa.stepUpOpen).toBe(true))

    mfa.reset()

    expect(await pending).toBe(false)
    expect(mfa.loaded).toBe(false)
    expect(mfa.factors).toEqual([])
    expect(mfa.currentLevel).toBeNull()
    expect(mfa.enrollment).toBeNull()
    expect(mfa.stepUpOpen).toBe(false)
  })
})
