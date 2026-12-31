import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const NO_REQUEST = 'a request was attempted'

vi.mock('@/lib/supabase', () => ({
  supabase: new Proxy(
    {},
    {
      get() {
        throw new Error(NO_REQUEST)
      },
    },
  ),
}))

import { assertCanWrite } from '@/lib/write-guard'
import { READ_ONLY_REASON, canWriteRole, usePermissions } from '@/lib/use-permissions'
import * as activity from '@/lib/activity-api'
import * as applicants from '@/lib/applicants-api'
import * as boards from '@/lib/boards-api'
import * as fit from '@/lib/fit-api'
import * as storage from '@/lib/storage-api'
import { useOrganizationsStore } from '@/stores/organizations'
import type { OrganizationRole } from '@/types/organization'

function setRoles(roles: Record<string, OrganizationRole>, active: string): void {
  const organizations = useOrganizationsStore()
  organizations.memberships = Object.entries(roles).map(([id, role]) => ({
    id,
    name: `Org ${id}`,
    role,
  }))
  organizations.activeOrganizationId = active
}

type Call = () => Promise<unknown>

const file = { name: 'cv.pdf', size: 10, type: 'application/pdf' } as unknown as File

const writes: [string, Call][] = [
  ['createBoard', () => boards.createBoard('org-1', {} as never)],
  ['updateBoard', () => boards.updateBoard('org-1', 'b1', {} as never)],
  ['deleteBoard', () => boards.deleteBoard('org-1', 'b1')],
  ['addBoardColumn', () => boards.addBoardColumn('org-1', 'b1', 'Stage')],
  ['renameBoardColumn', () => boards.renameBoardColumn('org-1', 'c1', 'Stage')],
  ['deleteBoardColumn', () => boards.deleteBoardColumn('org-1', 'c1')],
  ['reorderBoardColumns', () => boards.reorderBoardColumns('org-1', 'b1', ['c1'])],
  ['createApplicant', () => applicants.createApplicant('org-1', 'b1', 'c1', {} as never)],
  ['updateApplicant', () => applicants.updateApplicant('org-1', 'a1', {} as never)],
  ['deleteApplicant', () => applicants.deleteApplicant('org-1', 'a1')],
  ['reopenApplicantIfStatus', () => applicants.reopenApplicantIfStatus('org-1', 'a1', 'hired')],
  ['recordApplicantEditEvent', () => activity.recordApplicantEditEvent('a1')],
  [
    'createApplicantNote',
    () =>
      activity.createApplicantNote('org-1', {
        boardId: 'b1',
        applicantId: 'a1',
        authorName: 'Sam',
        body: 'A note',
      }),
  ],
  ['uploadApplicantCv', () => storage.uploadApplicantCv('a1', file)],
  ['deleteApplicantCv', () => storage.deleteApplicantCv('a1/cv.pdf')],
  ['uploadBoardJobSpec', () => storage.uploadBoardJobSpec('b1', file)],
  ['updateBoardJobSpec', () => storage.updateBoardJobSpec('b1', {} as never, {} as never)],
  ['deleteBoardJobSpec', () => storage.deleteBoardJobSpec('b1/job-spec.pdf')],
  ['analyzeApplicantFit', () => fit.analyzeApplicantFit({} as never)],
]

describe('canWriteRole', () => {
  it('lets owners and admins write, and nobody else', () => {
    expect(canWriteRole('owner')).toBe(true)
    expect(canWriteRole('admin')).toBe(true)
    expect(canWriteRole('member')).toBe(false)
    expect(canWriteRole(null)).toBe(false)
    expect(canWriteRole(undefined)).toBe(false)
  })
})

describe('usePermissions', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it.each([
    ['owner', true, true, ''],
    ['admin', true, false, ''],
    ['member', false, false, READ_ONLY_REASON],
  ] as const)('reports %s correctly', (role, canWrite, isOwner, reason) => {
    setRoles({ 'org-1': role }, 'org-1')
    const permissions = usePermissions()

    expect(permissions.role.value).toBe(role)
    expect(permissions.canWrite.value).toBe(canWrite)
    expect(permissions.isOwner.value).toBe(isOwner)
    expect(permissions.readOnlyReason.value).toBe(reason)
  })

  it('has no write access without an organization', () => {
    const permissions = usePermissions()

    expect(permissions.role.value).toBeNull()
    expect(permissions.canWrite.value).toBe(false)
  })

  it('follows the active organization when it changes', () => {
    setRoles({ 'org-1': 'owner', 'org-2': 'member' }, 'org-1')
    const permissions = usePermissions()
    expect(permissions.canWrite.value).toBe(true)

    useOrganizationsStore().activeOrganizationId = 'org-2'
    expect(permissions.canWrite.value).toBe(false)
  })
})

describe('assertCanWrite', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('refuses a member of the active organization', () => {
    setRoles({ 'org-1': 'member' }, 'org-1')

    expect(() => assertCanWrite()).toThrow(READ_ONLY_REASON)
    expect(() => assertCanWrite('org-1')).toThrow(READ_ONLY_REASON)
  })

  it('checks the organization it is given, not the active one', () => {
    setRoles({ 'org-1': 'admin', 'org-2': 'member' }, 'org-1')

    expect(() => assertCanWrite()).not.toThrow()
    expect(() => assertCanWrite('org-2')).toThrow(READ_ONLY_REASON)
    expect(() => assertCanWrite('org-1')).not.toThrow()
  })

  it.each(['owner', 'admin'] as const)('lets the %s role through', (role) => {
    setRoles({ 'org-1': role }, 'org-1')

    expect(() => assertCanWrite()).not.toThrow()
  })

  it('leaves an unknown role to the database', () => {
    expect(() => assertCanWrite()).not.toThrow()
    expect(() => assertCanWrite('somewhere-else')).not.toThrow()
  })
})

describe('every write to hiring data', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it.each(writes)('%s is refused for a member before any request is made', async (_name, call) => {
    setRoles({ 'org-1': 'member' }, 'org-1')

    await expect(call()).rejects.toThrow(READ_ONLY_REASON)
  })

  it.each(writes)('%s is not blocked by the guard for an admin', async (_name, call) => {
    setRoles({ 'org-1': 'admin' }, 'org-1')

    const outcome = await call().then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )

    expect(outcome).not.toBe(READ_ONLY_REASON)
  })
})

describe('reads stay open to members', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('does not guard reads', async () => {
    setRoles({ 'org-1': 'member' }, 'org-1')

    for (const read of [
      () => boards.fetchBoards('org-1'),
      () => storage.createApplicantCvUrl('a1/cv.pdf'),
      () => storage.downloadBoardJobSpec('b1/job-spec.pdf'),
      () => activity.fetchApplicantEvents('org-1', 'b1', 'a1'),
    ]) {
      const message = await read().then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      )

      expect(message).toBe(NO_REQUEST)
    }
  })
})
