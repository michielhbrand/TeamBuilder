import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { Session } from '@supabase/supabase-js'
import type { Board, Candidate } from '@/types/pipeline'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  onAuthStateChange: vi.fn<(...args: unknown[]) => unknown>(),
  signInWithPassword: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  verifyOtp: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  updateUser: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  resetPasswordForEmail: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  signOut: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  fetchApplicantEvents: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  fetchApplicantNotes: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  fetchRecentEvents: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  fetchHiringMonthly: vi.fn<() => Promise<unknown>>(),
  fetchHireHistory: vi.fn<() => Promise<unknown>>(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: mocks,
  },
}))
vi.mock('@/lib/history-api', () => ({
  fetchHiringMonthly: mocks.fetchHiringMonthly,
  fetchHireHistory: mocks.fetchHireHistory,
}))
vi.mock('@/lib/activity-api', () => ({
  fetchApplicantEvents: mocks.fetchApplicantEvents,
  fetchApplicantNotes: mocks.fetchApplicantNotes,
  fetchRecentEvents: mocks.fetchRecentEvents,
  createApplicantNote: vi.fn<(...args: unknown[]) => unknown>(),
  recordApplicantEditEvent: vi.fn<(...args: unknown[]) => unknown>(),
}))

import { useApplicantActivityStore } from '@/stores/applicant-activity'
import { useApplicantsStore } from '@/stores/applicants'
import { useAuthStore } from '@/stores/auth'
import { useBoardsStore } from '@/stores/boards'
import { useHistoryStore } from '@/stores/history'
import { useOrganizationsStore } from '@/stores/organizations'
import { useUndoStore } from '@/stores/undo'

const candidate: Candidate = {
  id: 'c1',
  boardId: 'b1',
  name: 'Amara Okafor',
  email: 'amara@example.com',
  phone: '+1 555 010 2000',
  currentRole: 'Product Designer',
  remChannel: '',
  salaryBand: '',
  noticePeriodMonths: 0,
  salaryExpectationCents: 0,
  favorite: false,
  stepId: 's1',
  status: 'active',
  appliedAt: '2026-11-01T00:00:00Z',
  stepEnteredAt: '2026-11-03T00:00:00Z',
  education: [],
  experience: [],
  skills: [],
}

const board: Board = {
  id: 'b1',
  name: 'Frontend Engineer',
  department: 'Engineering',
  openPositions: 1,
  deadline: '2026-12-31',
  openedAt: '2026-01-01T00:00:00.000Z',
  steps: [{ id: 's1', name: 'Applied', position: 0 }],
  candidates: [candidate],
}

const session = {
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  expires_in: 3600,
  token_type: 'bearer',
  user: {
    id: 'user-1',
    email: 'demo@example.com',
    app_metadata: { provider: 'email' },
    user_metadata: {},
    aud: 'authenticated',
    created_at: '2026-01-01T00:00:00Z',
  },
} as unknown as Session

describe('auth store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const organizations = useOrganizationsStore()
    organizations.memberships = [{ id: 'org-1', name: 'Test Org', role: 'owner' }]
    organizations.activeOrganizationId = 'org-1'
    vi.clearAllMocks()

    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null })
    mocks.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn<() => void>() } },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('initializes from the existing Supabase session', async () => {
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    const auth = useAuthStore()

    await auth.initialize()

    expect(auth.initialized).toBe(true)
    expect(auth.isAuthenticated).toBe(true)
    expect(auth.user?.email).toBe('demo@example.com')
    expect(mocks.onAuthStateChange).toHaveBeenCalledOnce()
  })

  it('signs in with email and password', async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session }, error: null })
    const auth = useAuthStore()

    const signedIn = await auth.signIn('demo@example.com', 'password')

    expect(signedIn).toBe(true)
    expect(auth.isAuthenticated).toBe(true)
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'demo@example.com',
      password: 'password',
    })
  })

  it('exposes a friendly message for invalid credentials', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: new Error('Invalid login credentials'),
    })
    const auth = useAuthStore()

    const signedIn = await auth.signIn('demo@example.com', 'wrong-password')

    expect(signedIn).toBe(false)
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.error).toBe('Invalid email or password.')
  })

  it('verifies an invite token hash and starts password setup', async () => {
    mocks.verifyOtp.mockResolvedValue({ data: { session }, error: null })
    const auth = useAuthStore()
    auth.linkType = 'invite'
    auth.linkTokenHash = 'token-hash'

    const verified = await auth.verifyLink()

    expect(verified).toBe(true)
    expect(auth.isAuthenticated).toBe(true)
    expect(auth.passwordSetupRequired).toBe(true)
    expect(auth.linkTokenHash).toBeNull()
    expect(mocks.verifyOtp).toHaveBeenCalledWith({
      token_hash: 'token-hash',
      type: 'invite',
    })
  })

  it('explains a consumed invite token', async () => {
    mocks.verifyOtp.mockResolvedValue({
      data: { session: null },
      error: new Error('Email link is invalid or has expired'),
    })
    const auth = useAuthStore()
    auth.linkType = 'invite'
    auth.linkTokenHash = 'used-token'

    const verified = await auth.verifyLink()

    expect(verified).toBe(false)
    expect(auth.isAuthenticated).toBe(false)
    expect(auth.error).toBe('This link is invalid or has expired. Ask for a new invitation.')
  })

  it('sets a password and clears the setup requirement', async () => {
    mocks.updateUser.mockResolvedValue({ data: { user: session.user }, error: null })
    const auth = useAuthStore()
    auth.passwordSetupRequired = true

    const updated = await auth.setPassword('new-password')

    expect(updated).toBe(true)
    expect(auth.passwordSetupRequired).toBe(false)
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'new-password' })
  })

  it('explains a password that is too short', async () => {
    mocks.updateUser.mockResolvedValue({
      data: { user: null },
      error: new Error('Password should be at least 8 characters'),
    })
    const auth = useAuthStore()

    const updated = await auth.setPassword('short')

    expect(updated).toBe(false)
    expect(auth.error).toBe('Password must be at least 8 characters.')
  })

  it('requires a full name and persists it to user metadata', async () => {
    const updatedUser = {
      ...session.user,
      user_metadata: { full_name: 'Ada Lovelace' },
    }
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    mocks.updateUser.mockResolvedValue({ data: { user: updatedUser }, error: null })
    const auth = useAuthStore()
    await auth.initialize()

    expect(auth.fullName).toBe('')
    expect(auth.fullNameRequired).toBe(true)
    expect(auth.actorName).toBe('demo@example.com')

    const saved = await auth.updateFullName('  Ada Lovelace  ')

    expect(saved).toBe(true)
    expect(auth.fullName).toBe('Ada Lovelace')
    expect(auth.fullNameRequired).toBe(false)
    expect(auth.actorName).toBe('Ada Lovelace')
    expect(mocks.updateUser).toHaveBeenCalledWith({
      data: { full_name: 'Ada Lovelace' },
    })
  })

  it('rejects an empty full name', async () => {
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    const auth = useAuthStore()
    await auth.initialize()

    const saved = await auth.updateFullName('   ')

    expect(saved).toBe(false)
    expect(auth.error).toBe('Enter your full name.')
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('resets workspace stores when Supabase reports a signed-out session', async () => {
    let handler: ((event: string, nextSession: Session | null) => void) | undefined
    mocks.onAuthStateChange.mockImplementation((callback) => {
      handler = callback as (event: string, nextSession: Session | null) => void
      return { data: { subscription: { unsubscribe: vi.fn<() => void>() } } }
    })
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    mocks.fetchApplicantEvents.mockResolvedValue([
      {
        id: 'e1',
        boardId: 'b1',
        applicantId: 'c1',
        actorName: 'Emma Brand',
        action: 'created',
        message: 'Emma Brand created Amara Okafor',
        createdAt: '2026-11-09T10:00:00Z',
      },
    ])
    mocks.fetchApplicantNotes.mockResolvedValue([
      {
        id: 'n1',
        boardId: 'b1',
        applicantId: 'c1',
        authorName: 'Emma Brand',
        body: 'Strong portfolio.',
        createdAt: '2026-11-09T10:00:00Z',
      },
    ])

    const auth = useAuthStore()
    await auth.initialize()

    const boards = useBoardsStore()
    const applicants = useApplicantsStore()
    const activity = useApplicantActivityStore()
    boards.boards = [board]
    boards.initialized = true

    vi.useFakeTimers()
    applicants.updateCandidateField('c1', 'name', 'Amara O.')
    await activity.loadEvents('c1')
    await activity.loadNotes('c1')

    expect(applicants.pendingProfileValues('c1')).toEqual({ name: 'Amara O.' })
    expect(activity.eventsFor('c1')).toHaveLength(1)
    expect(activity.notesFor('c1')).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(1)
    expect(handler).toBeTypeOf('function')

    handler?.('SIGNED_OUT', null)

    expect(auth.isAuthenticated).toBe(false)
    expect(boards.boards).toEqual([])
    expect(boards.initialized).toBe(false)
    expect(activity.eventsFor('c1')).toEqual([])
    expect(activity.notesFor('c1')).toEqual([])
    expect(applicants.pendingProfileValues('c1')).toBeUndefined()
    expect(useOrganizationsStore().activeOrganizationId).toBeNull()
    expect(useOrganizationsStore().memberships).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('signing out resets the history store', async () => {
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    mocks.signOut.mockResolvedValue({ error: null })
    mocks.fetchHiringMonthly.mockResolvedValue([
      { month: '2026-10-01', department: 'Engineering', applicantsIn: 1, hired: 0, rejected: 0 },
    ])
    mocks.fetchHireHistory.mockResolvedValue([])
    const auth = useAuthStore()
    await auth.initialize()
    const history = useHistoryStore()
    await history.initialize()

    await auth.signOut()

    expect(history.initialized).toBe(false)
    expect(history.months).toEqual([])
  })

  it('a signed-out session event resets recent activity', async () => {
    let handler: ((event: string, nextSession: Session | null) => void) | undefined
    mocks.onAuthStateChange.mockImplementation((callback) => {
      handler = callback as (event: string, nextSession: Session | null) => void
      return { data: { subscription: { unsubscribe: vi.fn<() => void>() } } }
    })
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    mocks.fetchRecentEvents.mockResolvedValue([
      {
        id: 'e1',
        boardId: 'b1',
        applicantId: 'c1',
        actorName: 'Emma Brand',
        action: 'created',
        message: 'Emma Brand created Amara Okafor',
        createdAt: '2026-11-09T10:00:00Z',
      },
    ])
    const auth = useAuthStore()
    await auth.initialize()
    const activity = useApplicantActivityStore()
    await activity.loadRecent()
    expect(activity.recent).toHaveLength(1)

    handler?.('SIGNED_OUT', null)

    expect(activity.recent).toEqual([])
    expect(activity.recentLoaded).toBe(false)
  })

  it('signing out resets the undo store', async () => {
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    mocks.signOut.mockResolvedValue({ error: null })
    const auth = useAuthStore()
    await auth.initialize()
    const undo = useUndoStore()
    undo.push('Amara hired', vi.fn<() => Promise<void>>())

    await auth.signOut()

    expect(undo.entry).toBeNull()
  })

  it('clears the session on sign out', async () => {
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    mocks.signOut.mockResolvedValue({ error: null })
    const auth = useAuthStore()
    await auth.initialize()

    await auth.signOut()

    expect(auth.isAuthenticated).toBe(false)
    expect(auth.user).toBeNull()
    expect(mocks.signOut).toHaveBeenCalledOnce()
  })

  it('clearError drops a stale error', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: new Error('Invalid login credentials'),
    })
    const auth = useAuthStore()
    await auth.signIn('a@b.co', 'x')
    expect(auth.error).toBe('Invalid email or password.')

    auth.clearError()

    expect(auth.error).toBeNull()
  })

  it('requestPasswordReset clears a prior error before validating', async () => {
    const auth = useAuthStore()
    auth.error = 'Invalid email or password.'

    await auth.requestPasswordReset('bad')

    expect(auth.error).toBe('Enter a valid email address.')
    auth.error = 'old'
    mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
    await auth.requestPasswordReset('a@b.co')
    expect(auth.error).toBeNull()
  })

  it('requestPasswordReset calls resetPasswordForEmail with a redirect to the app root', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
    const auth = useAuthStore()

    const sent = await auth.requestPasswordReset('a@b.co')

    expect(sent).toBe(true)
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith('a@b.co', {
      redirectTo: `${window.location.origin}${import.meta.env.BASE_URL}`,
    })
  })

  it('requestPasswordReset trims the email and rejects a malformed one without calling Supabase', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
    const auth = useAuthStore()

    expect(await auth.requestPasswordReset('not-an-email')).toBe(false)
    expect(auth.error).toBe('Enter a valid email address.')
    expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled()

    expect(await auth.requestPasswordReset('  a@b.co  ')).toBe(true)
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith('a@b.co', expect.anything())
  })

  it('requestPasswordReset returns true for any address Supabase accepts', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
    const auth = useAuthStore()

    expect(await auth.requestPasswordReset('nobody@example.com')).toBe(true)
    expect(auth.error).toBeNull()
  })

  it('requestPasswordReset maps rate-limit errors', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: new Error('email rate limit exceeded'),
    })
    const auth = useAuthStore()

    expect(await auth.requestPasswordReset('a@b.co')).toBe(false)
    expect(auth.error).toBe('Too many requests. Wait a minute and try again.')
  })

  it('requestPasswordReset treats the per-user throttle as success so existence is not revealed', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: Object.assign(
        new Error('For security purposes, you can only request this after 47 seconds.'),
        { code: 'over_email_send_rate_limit', status: 429 },
      ),
    })
    const auth = useAuthStore()

    expect(await auth.requestPasswordReset('a@b.co')).toBe(true)
    expect(auth.error).toBeNull()
  })

  it('requestPasswordReset treats the throttle message as success without an error code', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: new Error('For security purposes, you can only request this after 12 seconds.'),
    })
    const auth = useAuthStore()

    expect(await auth.requestPasswordReset('a@b.co')).toBe(true)
    expect(auth.error).toBeNull()
  })

  it('requestPasswordReset maps network failure', async () => {
    mocks.resetPasswordForEmail.mockRejectedValue(new Error('Failed to fetch'))
    const auth = useAuthStore()

    expect(await auth.requestPasswordReset('a@b.co')).toBe(false)
    expect(auth.error).toBe(
      'Could not reach Supabase. Check your connection and environment values.',
    )
  })
})
