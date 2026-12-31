import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ApplicantEvent, Board, Candidate } from '@/types/pipeline'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: Error) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })

  return { promise, resolve, reject }
}

const mocks = vi.hoisted(() => ({
  fetchBoards: vi.fn<(organizationId: string) => Promise<Board[]>>(),
  fetchHiringMonthly: vi.fn<(organizationId: string) => Promise<unknown[]>>(),
  fetchHireHistory: vi.fn<(organizationId: string) => Promise<unknown[]>>(),
  fetchApplicantEvents: vi.fn<(...args: string[]) => Promise<ApplicantEvent[]>>(),
  fetchApplicantNotes: vi.fn<(...args: string[]) => Promise<unknown[]>>(),
  fetchRecentEvents: vi.fn<(organizationId: string, limit: number) => Promise<ApplicantEvent[]>>(),
  fetchApplicantFitAnalysis: vi.fn<(...args: string[]) => Promise<unknown>>(),
  fetchBoardFitAnalyses: vi.fn<(...args: string[]) => Promise<unknown[]>>(),
}))

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/lib/boards-api', () => ({ fetchBoards: mocks.fetchBoards }))
vi.mock('@/lib/applicants-api', () => ({}))
vi.mock('@/lib/storage-api', () => ({}))
vi.mock('@/lib/history-api', () => ({
  fetchHiringMonthly: mocks.fetchHiringMonthly,
  fetchHireHistory: mocks.fetchHireHistory,
}))
vi.mock('@/lib/activity-api', () => ({
  fetchApplicantEvents: mocks.fetchApplicantEvents,
  fetchApplicantNotes: mocks.fetchApplicantNotes,
  fetchRecentEvents: mocks.fetchRecentEvents,
}))
vi.mock('@/lib/fit-api', () => ({
  fetchApplicantFitAnalysis: mocks.fetchApplicantFitAnalysis,
  fetchBoardFitAnalyses: mocks.fetchBoardFitAnalyses,
}))
vi.mock('@/lib/fit-hash', () => ({
  profileFingerprint: () => Promise.resolve('fingerprint'),
  sha256Bytes: () => Promise.resolve('hash'),
  sha256Text: () => Promise.resolve('hash'),
}))

import { useApplicantActivityStore } from '@/stores/applicant-activity'
import { useApplicantsStore } from '@/stores/applicants'
import { useBoardsStore } from '@/stores/boards'
import { useFitStore } from '@/stores/fit'
import { useHistoryStore } from '@/stores/history'
import { useOrganizationsStore } from '@/stores/organizations'

function candidate(id: string): Candidate {
  return {
    id,
    boardId: 'b-a',
    name: id,
    email: '',
    phone: '',
    currentRole: '',
    remChannel: '',
    salaryBand: '',
    noticePeriodMonths: 0,
    salaryExpectationCents: 0,
    favorite: false,
    stepId: 's1',
    status: 'active',
    appliedAt: '2026-01-01T00:00:00Z',
    stepEnteredAt: '2026-01-01T00:00:00Z',
    education: [],
    experience: [],
    skills: [],
  }
}

function board(id: string, name: string, candidates: Candidate[] = []): Board {
  return {
    id,
    name,
    department: 'Engineering',
    openPositions: 1,
    deadline: '2030-01-01',
    openedAt: '2026-01-01T00:00:00Z',
    steps: [{ id: 's1', name: 'Applied', position: 0 }],
    candidates,
  }
}

const event = (id: string): ApplicantEvent => ({
  id,
  boardId: 'b-a',
  applicantId: 'c1',
  actorName: 'Sam',
  action: 'moved',
  message: `event ${id}`,
  createdAt: '2026-01-01T00:00:00Z',
})

function switchTo(organizationId: string): void {
  useOrganizationsStore().activeOrganizationId = organizationId
}

describe('a slow answer from the previous organization', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useOrganizationsStore().memberships = [
      { id: 'org-a', name: 'A', role: 'owner' },
      { id: 'org-b', name: 'B', role: 'owner' },
    ]
    switchTo('org-a')
  })

  it('never fills the boards of the new organization (initialize)', async () => {
    const slow = deferred<Board[]>()
    mocks.fetchBoards.mockImplementation((id) =>
      id === 'org-a' ? slow.promise : Promise.resolve([board('b-b', 'B board')]),
    )
    const store = useBoardsStore()

    const first = store.initialize()
    switchTo('org-b')
    store.reset()
    await store.initialize()
    slow.resolve([board('b-a', 'A board')])
    await first

    expect(store.boards.map((item) => item.name)).toEqual(['B board'])
    expect(store.initialized).toBe(true)
  })

  it('never merges into the boards of the new organization (refresh)', async () => {
    mocks.fetchBoards.mockResolvedValueOnce([board('b-a', 'A board')])
    const store = useBoardsStore()
    await store.initialize()

    const slow = deferred<Board[]>()
    mocks.fetchBoards.mockImplementationOnce(() => slow.promise)
    const refreshing = store.refresh()
    switchTo('org-b')
    store.reset()
    mocks.fetchBoards.mockResolvedValueOnce([board('b-b', 'B board')])
    await store.initialize()
    slow.resolve([board('b-a', 'A board, changed')])
    await refreshing

    expect(store.boards.map((item) => item.name)).toEqual(['B board'])
  })

  it('does not show another organization an error from the previous one', async () => {
    const slow = deferred<Board[]>()
    mocks.fetchBoards.mockImplementationOnce(() => slow.promise)
    const store = useBoardsStore()

    const first = store.initialize()
    switchTo('org-b')
    store.reset()
    slow.reject(new Error('organization A failed'))
    await first

    expect(store.error).toBeNull()
  })

  it('never fills the hiring history of the new organization', async () => {
    const slow = deferred<unknown[]>()
    mocks.fetchHiringMonthly.mockImplementation((id) =>
      id === 'org-a' ? slow.promise : Promise.resolve([{ month: 'B' }]),
    )
    mocks.fetchHireHistory.mockResolvedValue([])
    const store = useHistoryStore()

    const first = store.initialize()
    switchTo('org-b')
    store.reset()
    await store.initialize()
    slow.resolve([{ month: 'A' }])
    await first

    expect(store.months).toEqual([{ month: 'B' }])
  })

  it('never shows the previous organization\u2019s latest activity', async () => {
    const slow = deferred<ApplicantEvent[]>()
    mocks.fetchRecentEvents.mockImplementation((id) =>
      id === 'org-a' ? slow.promise : Promise.resolve([event('b-1')]),
    )
    const store = useApplicantActivityStore()

    const first = store.loadRecent()
    switchTo('org-b')
    store.reset()
    await store.loadRecent()
    slow.resolve([event('a-1')])
    await first

    expect(store.recent.map((item) => item.id)).toEqual(['b-1'])
  })

  it('never stores events fetched for the previous organization', async () => {
    mocks.fetchBoards.mockResolvedValue([board('b-a', 'A board', [candidate('c1')])])
    await useBoardsStore().initialize()
    const slow = deferred<ApplicantEvent[]>()
    mocks.fetchApplicantEvents.mockImplementation(() => slow.promise)
    const store = useApplicantActivityStore()

    const loading = store.loadEvents('c1')
    switchTo('org-b')
    store.reset()
    slow.resolve([event('a-1')])
    await loading

    expect(store.eventsFor('c1')).toEqual([])
    expect(useApplicantsStore().candidateById('c1')).toBeDefined()
  })

  it('never stores a fit analysis fetched for the previous organization', async () => {
    mocks.fetchBoards.mockResolvedValue([board('b-a', 'A board', [candidate('c1')])])
    await useBoardsStore().initialize()
    const slow = deferred<unknown>()
    mocks.fetchApplicantFitAnalysis.mockImplementation(() => slow.promise)
    const store = useFitStore()

    const loading = store.load('c1')
    switchTo('org-b')
    store.reset()
    slow.resolve({ applicantId: 'c1', boardId: 'b-a', result: {}, updatedAt: '2026-01-01' })
    const result = await loading

    expect(result).toBeUndefined()
    expect(store.analysisFor('c1')).toBeUndefined()
  })

  it('never stores board fit analyses fetched for the previous organization', async () => {
    const slow = deferred<unknown[]>()
    mocks.fetchBoardFitAnalyses.mockImplementation(() => slow.promise)
    const store = useFitStore()

    const loading = store.loadBoard('b-a')
    switchTo('org-b')
    store.reset()
    slow.resolve([{ applicantId: 'c1', boardId: 'b-a', result: {}, updatedAt: '2026-01-01' }])
    await loading

    expect(store.analysisFor('c1')).toBeUndefined()
  })

  describe('loading flags and errors of the old organization', () => {
    it('does not leave the new organization stuck loading, or showing the old error (boards)', async () => {
      const slowOld = deferred<Board[]>()
      mocks.fetchBoards.mockImplementationOnce(() => slowOld.promise)
      const store = useBoardsStore()

      const first = store.initialize()
      switchTo('org-b')
      store.reset()

      // The new organization's own load is still in flight when the old one fails.
      const slowNew = deferred<Board[]>()
      mocks.fetchBoards.mockImplementationOnce(() => slowNew.promise)
      const second = store.initialize()
      expect(store.loading).toBe(true)

      slowOld.reject(new Error('organization A failed'))
      await first

      expect(store.error).toBeNull()
      expect(store.loading).toBe(true)

      slowNew.resolve([board('b-b', 'B board')])
      await second

      expect(store.loading).toBe(false)
      expect(store.boards.map((item) => item.name)).toEqual(['B board'])
    })

    it('a late refresh from the old organization changes neither the flag nor the error', async () => {
      mocks.fetchBoards.mockResolvedValueOnce([board('b-a', 'A board')])
      const store = useBoardsStore()
      await store.initialize()

      const slow = deferred<Board[]>()
      mocks.fetchBoards.mockImplementationOnce(() => slow.promise)
      const refreshing = store.refresh()
      expect(store.refreshing).toBe(true)
      switchTo('org-b')
      store.reset()
      store.refreshing = true
      slow.reject(new Error('organization A failed'))
      await refreshing

      expect(store.error).toBeNull()
      expect(store.refreshing).toBe(true)
    })

    it('does not show the old organization\u2019s history error or clear the new loading flag', async () => {
      const slow = deferred<unknown[]>()
      mocks.fetchHiringMonthly.mockImplementationOnce(() => slow.promise)
      mocks.fetchHireHistory.mockResolvedValue([])
      const store = useHistoryStore()

      const first = store.initialize()
      switchTo('org-b')
      store.reset()
      store.loading = true
      slow.reject(new Error('organization A failed'))
      await first

      expect(store.error).toBeNull()
      expect(store.loading).toBe(true)
    })

    it('a late history refresh from the old organization is dropped', async () => {
      mocks.fetchHiringMonthly.mockResolvedValueOnce([{ month: 'A' }])
      mocks.fetchHireHistory.mockResolvedValue([])
      const store = useHistoryStore()
      await store.initialize()

      const slow = deferred<unknown[]>()
      mocks.fetchHiringMonthly.mockImplementationOnce(() => slow.promise)
      const refreshing = store.refresh()
      switchTo('org-b')
      slow.resolve([{ month: 'A, changed' }])
      await refreshing

      expect(store.months).toEqual([{ month: 'A' }])
    })

    it('a late history refresh does not clear the refreshing flag of the new organization', async () => {
      mocks.fetchHiringMonthly.mockResolvedValueOnce([{ month: 'A' }])
      mocks.fetchHireHistory.mockResolvedValue([])
      const store = useHistoryStore()
      await store.initialize()

      const slowOld = deferred<unknown[]>()
      mocks.fetchHiringMonthly.mockImplementationOnce(() => slowOld.promise)
      const oldRefresh = store.refresh()

      switchTo('org-b')
      store.reset()
      mocks.fetchHiringMonthly.mockResolvedValueOnce([{ month: 'B' }])
      await store.initialize()

      // The new organization starts its own refresh, which is still running when the old one lands.
      const slowNew = deferred<unknown[]>()
      mocks.fetchHiringMonthly.mockImplementationOnce(() => slowNew.promise)
      const newRefresh = store.refresh()
      slowOld.resolve([{ month: 'A, changed' }])
      await oldRefresh

      // The flag is still set, so a second refresh is refused rather than started.
      const callsBefore = mocks.fetchHiringMonthly.mock.calls.length
      await store.refresh()
      expect(mocks.fetchHiringMonthly.mock.calls.length).toBe(callsBefore)

      slowNew.resolve([{ month: 'B, changed' }])
      await newRefresh

      expect(store.months).toEqual([{ month: 'B, changed' }])
    })

    it('a late history refresh failure from the old organization shows no error', async () => {
      mocks.fetchHiringMonthly.mockResolvedValueOnce([{ month: 'A' }])
      mocks.fetchHireHistory.mockResolvedValue([])
      const store = useHistoryStore()
      await store.initialize()

      const slow = deferred<unknown[]>()
      mocks.fetchHiringMonthly.mockImplementationOnce(() => slow.promise)
      const refreshing = store.refresh()
      switchTo('org-b')
      slow.reject(new Error('organization A failed'))
      await refreshing

      expect(store.error).toBeNull()
    })

    it('does not show the old organization\u2019s error on events, notes or latest activity', async () => {
      mocks.fetchBoards.mockResolvedValue([board('b-a', 'A board', [candidate('c1')])])
      await useBoardsStore().initialize()
      const store = useApplicantActivityStore()

      const slowEvents = deferred<ApplicantEvent[]>()
      mocks.fetchApplicantEvents.mockImplementationOnce(() => slowEvents.promise)
      const events = store.loadEvents('c1')
      const slowNotes = deferred<unknown[]>()
      mocks.fetchApplicantNotes.mockImplementationOnce(() => slowNotes.promise)
      const notes = store.loadNotes('c1')
      const slowRecent = deferred<ApplicantEvent[]>()
      mocks.fetchRecentEvents.mockImplementationOnce(() => slowRecent.promise)
      const recent = store.loadRecent()

      switchTo('org-b')
      store.reset()
      slowEvents.reject(new Error('organization A failed'))
      slowNotes.reject(new Error('organization A failed'))
      slowRecent.reject(new Error('organization A failed'))
      await Promise.all([events, notes, recent])

      expect(store.error).toBeNull()
      expect(store.recentError).toBeNull()
    })

    it('never stores notes fetched for the previous organization, nor clears the new loading flags', async () => {
      mocks.fetchBoards.mockResolvedValue([board('b-a', 'A board', [candidate('c1')])])
      await useBoardsStore().initialize()
      const store = useApplicantActivityStore()
      const slowNotes = deferred<unknown[]>()
      mocks.fetchApplicantNotes.mockImplementationOnce(() => slowNotes.promise)
      const slowEvents = deferred<ApplicantEvent[]>()
      mocks.fetchApplicantEvents.mockImplementationOnce(() => slowEvents.promise)

      const oldNotes = store.loadNotes('c1')
      const oldEvents = store.loadEvents('c1')
      expect(store.notesLoadingFor('c1')).toBe(true)

      // The person is now in organization B and starts the same loads there.
      switchTo('org-b')
      store.reset()
      const newNotes = deferred<unknown[]>()
      const newEvents = deferred<ApplicantEvent[]>()
      mocks.fetchApplicantNotes.mockImplementationOnce(() => newNotes.promise)
      mocks.fetchApplicantEvents.mockImplementationOnce(() => newEvents.promise)
      const freshNotes = store.loadNotes('c1')
      const freshEvents = store.loadEvents('c1')

      slowNotes.resolve([{ id: 'n-old' }])
      slowEvents.resolve([event('a-1')])
      await Promise.all([oldNotes, oldEvents])

      expect(store.notesFor('c1')).toEqual([])
      expect(store.eventsFor('c1')).toEqual([])
      expect(store.notesLoadingFor('c1')).toBe(true)
      expect(store.eventsLoadingFor('c1')).toBe(true)

      newNotes.resolve([])
      newEvents.resolve([])
      await Promise.all([freshNotes, freshEvents])
      expect(store.notesLoadingFor('c1')).toBe(false)
    })

    it('never shows the old organization\u2019s fit error, and leaves the new loading flags alone', async () => {
      mocks.fetchBoards.mockResolvedValue([board('b-a', 'A board', [candidate('c1')])])
      await useBoardsStore().initialize()
      const store = useFitStore()

      const slowOne = deferred<unknown>()
      mocks.fetchApplicantFitAnalysis.mockImplementationOnce(() => slowOne.promise)
      const one = store.load('c1')
      const slowBoard = deferred<unknown[]>()
      mocks.fetchBoardFitAnalyses.mockImplementationOnce(() => slowBoard.promise)
      const whole = store.loadBoard('b-a')

      switchTo('org-b')
      store.reset()
      store.loading = { c1: true }
      store.boardLoading = { 'b-a': true }
      slowOne.reject(new Error('organization A failed'))
      slowBoard.reject(new Error('organization A failed'))
      await Promise.all([one, whole])

      expect(store.errorFor('c1')).toBeNull()
      expect(store.boardErrorFor('b-a')).toBeNull()
      expect(store.isLoadingFor('c1')).toBe(true)
      expect(store.isBoardLoading('b-a')).toBe(true)
    })
  })

  it('still applies an answer when the organization did not change', async () => {
    mocks.fetchBoards.mockResolvedValue([board('b-a', 'A board')])
    const store = useBoardsStore()

    await store.initialize()

    expect(store.boards.map((item) => item.name)).toEqual(['A board'])
  })
})
