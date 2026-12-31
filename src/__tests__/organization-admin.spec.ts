import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { OrgActionError } from '@/lib/org-errors'
import type {
  AuditEntry,
  DeletedOrganization,
  OrganizationInvitation,
  OrganizationMember,
  PendingInvitation,
  PendingTransfer,
} from '@/types/organization'

const mocks = vi.hoisted(() => ({
  fetchCreationAllowance: vi.fn<() => Promise<number>>(),
  createOrganization: vi.fn<(name: string) => Promise<string>>(),
  fetchPendingInvitations: vi.fn<() => Promise<PendingInvitation[]>>(),
  acceptInvitation: vi.fn<(id: string) => Promise<string>>(),
  declineInvitation: vi.fn<(id: string) => Promise<void>>(),
  fetchMembers: vi.fn<(id: string) => Promise<OrganizationMember[]>>(),
  fetchInvitations: vi.fn<(id: string) => Promise<OrganizationInvitation[]>>(),
  sendInvitation: vi.fn<(id: string, email: string, role: string) => Promise<void>>(),
  revokeInvitation: vi.fn<(id: string) => Promise<void>>(),
  changeMemberRole: vi.fn<(org: string, user: string, role: string) => Promise<void>>(),
  removeMember: vi.fn<(org: string, user: string) => Promise<void>>(),
  leaveOrganization: vi.fn<(org: string) => Promise<void>>(),
  renameOrganization: vi.fn<(org: string, name: string) => Promise<void>>(),
  requestOwnershipTransfer: vi.fn<(org: string, user: string) => Promise<string>>(),
  fetchPendingTransfers: vi.fn<() => Promise<PendingTransfer[]>>(),
  acceptOwnershipTransfer: vi.fn<(org: string) => Promise<void>>(),
  cancelOwnershipTransfer: vi.fn<(org: string) => Promise<void>>(),
  deleteOrganization: vi.fn<(org: string, name: string) => Promise<string>>(),
  fetchDeletedOrganizations: vi.fn<() => Promise<DeletedOrganization[]>>(),
  restoreOrganization: vi.fn<(org: string) => Promise<void>>(),
  fetchAuditLog: vi.fn<(org: string, before: number | null) => Promise<AuditEntry[]>>(),
  fetchMemberships: vi.fn<() => Promise<unknown[]>>(),
  ensureFreshConfirmation: vi.fn<() => Promise<boolean>>(),
}))

vi.mock('@/lib/organization-admin-api', () => ({
  fetchCreationAllowance: mocks.fetchCreationAllowance,
  createOrganization: mocks.createOrganization,
  fetchPendingInvitations: mocks.fetchPendingInvitations,
  acceptInvitation: mocks.acceptInvitation,
  declineInvitation: mocks.declineInvitation,
  fetchMembers: mocks.fetchMembers,
  fetchInvitations: mocks.fetchInvitations,
  sendInvitation: mocks.sendInvitation,
  revokeInvitation: mocks.revokeInvitation,
  changeMemberRole: mocks.changeMemberRole,
  removeMember: mocks.removeMember,
  leaveOrganization: mocks.leaveOrganization,
  renameOrganization: mocks.renameOrganization,
  requestOwnershipTransfer: mocks.requestOwnershipTransfer,
  fetchPendingTransfers: mocks.fetchPendingTransfers,
  acceptOwnershipTransfer: mocks.acceptOwnershipTransfer,
  cancelOwnershipTransfer: mocks.cancelOwnershipTransfer,
  deleteOrganization: mocks.deleteOrganization,
  fetchDeletedOrganizations: mocks.fetchDeletedOrganizations,
  restoreOrganization: mocks.restoreOrganization,
  fetchAuditLog: mocks.fetchAuditLog,
}))
vi.mock('@/lib/organizations-api', () => ({
  fetchMemberships: mocks.fetchMemberships,
  claimInvitations: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([]),
}))
vi.mock('@/stores/mfa', () => ({
  useMfaStore: () => ({ ensureFreshConfirmation: mocks.ensureFreshConfirmation }),
}))

import { useOrganizationAdminStore } from '@/stores/organization-admin'
import { useOrganizationsStore } from '@/stores/organizations'

const member = (userId: string, role: 'owner' | 'admin' | 'member'): OrganizationMember => ({
  userId,
  name: `User ${userId}`,
  email: `${userId}@example.com`,
  role,
  joinedAt: '2026-12-01',
})

function setup(role: 'owner' | 'admin' | 'member' = 'owner') {
  const organizations = useOrganizationsStore()
  organizations.memberships = [{ id: 'org-1', name: 'Acme', role }]
  organizations.activeOrganizationId = 'org-1'

  return { organizations, admin: useOrganizationAdminStore() }
}

describe('organization admin store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.localStorage.clear()
    vi.clearAllMocks()
    mocks.ensureFreshConfirmation.mockResolvedValue(true)
    mocks.fetchMembers.mockResolvedValue([member('u1', 'owner'), member('u2', 'admin')])
    mocks.fetchInvitations.mockResolvedValue([])
    mocks.fetchPendingInvitations.mockResolvedValue([])
    mocks.fetchPendingTransfers.mockResolvedValue([])
    mocks.fetchDeletedOrganizations.mockResolvedValue([])
    mocks.fetchCreationAllowance.mockResolvedValue(0)
    mocks.fetchMemberships.mockResolvedValue([{ id: 'org-1', name: 'Acme', role: 'owner' }])
    for (const name of [
      'sendInvitation',
      'revokeInvitation',
      'changeMemberRole',
      'removeMember',
      'leaveOrganization',
      'renameOrganization',
      'acceptOwnershipTransfer',
      'cancelOwnershipTransfer',
      'declineInvitation',
      'restoreOrganization',
    ] as const) {
      mocks[name].mockResolvedValue(undefined)
    }
    mocks.requestOwnershipTransfer.mockResolvedValue('2027-01-01')
    mocks.deleteOrganization.mockResolvedValue('2027-01-01')
    mocks.acceptInvitation.mockResolvedValue('org-2')
    mocks.createOrganization.mockResolvedValue('org-9')
  })

  describe('loading', () => {
    it('loads members and, for admins, the sent invitations', async () => {
      const { admin } = setup('admin')

      await admin.loadOrganization()

      expect(admin.members).toHaveLength(2)
      expect(mocks.fetchInvitations).toHaveBeenCalledWith('org-1')
    })

    it('does not ask members for invitations they may not see', async () => {
      const { admin } = setup('member')

      await admin.loadOrganization()

      expect(mocks.fetchInvitations).not.toHaveBeenCalled()
      expect(admin.members).toHaveLength(2)
    })

    it('loads what is personal to the person: invitations, transfers, deleted organizations, allowance', async () => {
      mocks.fetchCreationAllowance.mockResolvedValue(2)
      const { admin } = setup()

      await admin.loadOwn()

      expect(admin.allowance).toBe(2)
    })

    it('keeps going when one personal list fails', async () => {
      mocks.fetchPendingInvitations.mockRejectedValue(new Error('x'))
      mocks.fetchCreationAllowance.mockResolvedValue(1)
      const { admin } = setup()

      await admin.loadOwn()

      expect(admin.pendingInvitations).toEqual([])
      expect(admin.allowance).toBe(1)
    })

    it('shows a plain message when the member list cannot be loaded', async () => {
      mocks.fetchMembers.mockRejectedValue(new OrgActionError('Only the owner can do this'))
      const { admin } = setup()

      await admin.loadOrganization()

      expect(admin.error).toBe('Only the owner can do this')
    })

    it('drops a response that arrives after the organization changed or the store was reset', async () => {
      let release: (value: OrganizationMember[]) => void = () => undefined
      mocks.fetchMembers.mockReturnValue(
        new Promise<OrganizationMember[]>((resolve) => {
          release = resolve
        }),
      )
      const { admin } = setup()

      const pending = admin.loadOrganization()
      admin.reset()
      release([member('stale', 'owner')])
      await pending

      expect(admin.members).toEqual([])
    })

    it('drops a response for the previous organization after a switch', async () => {
      let release: (value: OrganizationMember[]) => void = () => undefined
      mocks.fetchMembers.mockReturnValue(
        new Promise<OrganizationMember[]>((resolve) => {
          release = resolve
        }),
      )
      const { admin, organizations } = setup()

      const pending = admin.loadOrganization()
      organizations.activeOrganizationId = 'org-2'
      release([member('stale', 'owner')])
      await pending

      expect(admin.members).toEqual([])
    })

    it('pages the audit log from the oldest entry shown', async () => {
      const page = (from: number) =>
        Array.from({ length: 50 }, (_, index) => ({
          id: from - index,
          createdAt: '2026-12-01',
          action: 'member_added',
          actorEmail: null,
          actorRole: 'user',
          targetEmail: null,
          detail: {},
        }))
      mocks.fetchAuditLog
        .mockResolvedValueOnce(page(100))
        .mockResolvedValueOnce(page(50).slice(0, 10))
      const { admin } = setup()

      await admin.loadAudit()
      expect(admin.auditExhausted).toBe(false)
      await admin.loadAudit(true)

      expect(mocks.fetchAuditLog).toHaveBeenLastCalledWith('org-1', 51)
      expect(admin.audit).toHaveLength(60)
      expect(admin.auditExhausted).toBe(true)
    })
  })

  describe('actions', () => {
    it('invites a member without a fresh code, and reloads', async () => {
      const { admin } = setup()

      expect(await admin.invite('a@example.com', 'member')).toBe(true)

      expect(mocks.ensureFreshConfirmation).not.toHaveBeenCalled()
      expect(mocks.sendInvitation).toHaveBeenCalledWith('org-1', 'a@example.com', 'member')
      expect(admin.notice).toBe('The invitation was sent.')
      expect(mocks.fetchMembers).toHaveBeenCalled()
    })

    it('asks for a fresh code before inviting an admin, and stops if it is refused', async () => {
      mocks.ensureFreshConfirmation.mockResolvedValue(false)
      const { admin } = setup()

      expect(await admin.invite('a@example.com', 'admin')).toBe(false)

      expect(mocks.sendInvitation).not.toHaveBeenCalled()
    })

    it.each([
      [
        'changing a role',
        (admin: ReturnType<typeof useOrganizationAdminStore>) => admin.setRole('u2', 'member'),
      ],
      [
        'removing an admin',
        (admin: ReturnType<typeof useOrganizationAdminStore>) => admin.remove('u2', true),
      ],
      ['renaming', (admin: ReturnType<typeof useOrganizationAdminStore>) => admin.rename('New')],
      [
        'requesting a transfer',
        (admin: ReturnType<typeof useOrganizationAdminStore>) => admin.requestTransfer('u2'),
      ],
      [
        'accepting a transfer',
        (admin: ReturnType<typeof useOrganizationAdminStore>) => admin.acceptTransfer('org-1'),
      ],
      [
        'deleting',
        (admin: ReturnType<typeof useOrganizationAdminStore>) => admin.deleteActive('Acme'),
      ],
      [
        'restoring',
        (admin: ReturnType<typeof useOrganizationAdminStore>) => admin.restore('org-1'),
      ],
      [
        'creating an organization',
        (admin: ReturnType<typeof useOrganizationAdminStore>) => admin.create('New Org'),
      ],
    ])(
      'asks for a fresh code first when %s, and does nothing if it is refused',
      async (_label, act) => {
        mocks.ensureFreshConfirmation.mockResolvedValue(false)
        const { admin } = setup()

        expect(await act(admin)).toBeFalsy()

        for (const name of [
          'changeMemberRole',
          'removeMember',
          'renameOrganization',
          'requestOwnershipTransfer',
          'acceptOwnershipTransfer',
          'deleteOrganization',
          'restoreOrganization',
          'createOrganization',
        ] as const) {
          expect(mocks[name]).not.toHaveBeenCalled()
        }
      },
    )

    it('does not ask for a code to remove an ordinary member or leave', async () => {
      const { admin } = setup()

      expect(await admin.remove('u3', false)).toBe(true)
      expect(await admin.leave()).toBe(true)

      expect(mocks.ensureFreshConfirmation).not.toHaveBeenCalled()
    })

    it('retries once after the server asks for a newer confirmation', async () => {
      mocks.changeMemberRole
        .mockRejectedValueOnce(
          new OrgActionError('Confirm with your authenticator to continue.', true),
        )
        .mockResolvedValueOnce(undefined)
      const { admin } = setup()

      expect(await admin.setRole('u2', 'member')).toBe(true)

      expect(mocks.changeMemberRole).toHaveBeenCalledTimes(2)
      expect(mocks.ensureFreshConfirmation).toHaveBeenCalledTimes(2)
    })

    it('stops when the retry confirmation is cancelled', async () => {
      mocks.changeMemberRole.mockRejectedValue(new OrgActionError('Confirm', true))
      mocks.ensureFreshConfirmation.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      const { admin } = setup()

      expect(await admin.setRole('u2', 'member')).toBe(false)

      expect(mocks.changeMemberRole).toHaveBeenCalledOnce()
      expect(admin.error).toBe('Confirm with your authenticator to continue.')
    })

    it('shows the rule when an action is refused, and keeps the lists unchanged', async () => {
      mocks.changeMemberRole.mockRejectedValue(
        new OrgActionError('You cannot change your own role'),
      )
      const { admin } = setup()
      await admin.loadOrganization()
      mocks.fetchMembers.mockClear()

      expect(await admin.setRole('u1', 'member')).toBe(false)

      expect(admin.error).toBe('You cannot change your own role')
      expect(mocks.fetchMembers).not.toHaveBeenCalled()
    })

    it('replaces an unexpected error with a plain sentence', async () => {
      mocks.revokeInvitation.mockRejectedValue(
        new Error('relation "private.invitations" does not exist'),
      )
      const { admin } = setup()

      expect(await admin.revoke('inv-1')).toBe(false)

      expect(admin.error).toBe('That did not work. Try again in a moment.')
    })

    it('ignores a second action while one is running', async () => {
      let release: () => void = () => undefined
      mocks.revokeInvitation.mockReturnValue(
        new Promise<void>((resolve) => {
          release = resolve
        }),
      )
      const { admin } = setup()

      const first = admin.revoke('inv-1')
      expect(await admin.revoke('inv-2')).toBe(false)
      release()
      await first

      expect(mocks.revokeInvitation).toHaveBeenCalledOnce()
    })

    it('clears the previous message when a new action starts', async () => {
      const { admin } = setup()
      admin.error = 'old problem'

      await admin.revoke('inv-1')

      expect(admin.error).toBeNull()
    })

    it('resends by inviting the same address with the same role', async () => {
      const { admin } = setup()

      await admin.resend({
        id: 'i',
        email: 'late@example.com',
        role: 'member',
        invitedBy: null,
        createdAt: '',
        expiresAt: '',
        expired: true,
      })

      expect(mocks.sendInvitation).toHaveBeenCalledWith('org-1', 'late@example.com', 'member')
    })
  })

  describe('lifecycle', () => {
    it('refreshes the memberships after leaving, renaming, creating, deleting, restoring, and accepting', async () => {
      const { admin } = setup()

      for (const act of [
        () => admin.leave(),
        () => admin.rename('Renamed'),
        () => admin.create('Another'),
        () => admin.deleteActive('Acme'),
        () => admin.restore('org-1'),
        () => admin.accept('inv-1'),
      ]) {
        mocks.fetchMemberships.mockClear()
        await act()
        expect(mocks.fetchMemberships).toHaveBeenCalledOnce()
      }
    })

    it('returns the new organization id after accepting or creating', async () => {
      const { admin } = setup()

      expect(await admin.accept('inv-1')).toBe('org-2')
      expect(await admin.create('Another')).toBe('org-9')
    })

    it('returns nothing when accepting or creating fails', async () => {
      mocks.acceptInvitation.mockRejectedValue(new OrgActionError('Invitation not found'))
      mocks.createOrganization.mockRejectedValue(
        new OrgActionError('This organization name is not available'),
      )
      const { admin } = setup()

      expect(await admin.accept('inv-1')).toBeNull()
      expect(await admin.create('TeamBuilder')).toBeNull()
    })

    it('sends the typed name to delete exactly as typed', async () => {
      const { admin } = setup()

      await admin.deleteActive('  acme ')

      expect(mocks.deleteOrganization).toHaveBeenCalledWith('org-1', '  acme ')
    })

    it('does nothing without an active organization', async () => {
      const { admin, organizations } = setup()
      organizations.activeOrganizationId = null

      expect(await admin.invite('a@example.com', 'member')).toBe(false)
      expect(await admin.rename('x')).toBe(false)
      expect(await admin.leave()).toBe(false)
      expect(await admin.deleteActive('x')).toBe(false)
      expect(mocks.sendInvitation).not.toHaveBeenCalled()
    })
  })

  it('reset empties everything', async () => {
    const { admin } = setup()
    await admin.loadOrganization()
    admin.error = 'x'
    admin.notice = 'y'

    admin.reset()

    expect(admin.members).toEqual([])
    expect(admin.invitations).toEqual([])
    expect(admin.error).toBeNull()
    expect(admin.notice).toBeNull()
    expect(admin.allowance).toBe(0)
  })
})
