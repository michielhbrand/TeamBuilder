import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import { reactive } from 'vue'
import type {
  DeletedOrganization,
  OrganizationInvitation,
  OrganizationMember,
  OrganizationRole,
  PendingInvitation,
  PendingTransfer,
} from '@/types/organization'

const mocks = vi.hoisted(() => ({
  replace: vi.fn<(to: unknown) => Promise<void>>(),
  fetchMembers: vi.fn<(id: string) => Promise<OrganizationMember[]>>(),
  fetchInvitations: vi.fn<(id: string) => Promise<OrganizationInvitation[]>>(),
  fetchPendingInvitations: vi.fn<() => Promise<PendingInvitation[]>>(),
  fetchPendingTransfers: vi.fn<() => Promise<PendingTransfer[]>>(),
  fetchDeletedOrganizations: vi.fn<() => Promise<DeletedOrganization[]>>(),
  fetchCreationAllowance: vi.fn<() => Promise<number>>(),
  fetchAuditLog: vi.fn<(id: string, before: number | null) => Promise<unknown[]>>(),
  fetchLogoUrl: vi.fn<(id: string) => Promise<string | null>>(),
  sendInvitation: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  acceptInvitation: vi.fn<(id: string) => Promise<string>>(),
  declineInvitation: vi.fn<(id: string) => Promise<void>>(),
  createOrganization: vi.fn<(name: string) => Promise<string>>(),
  acceptOwnershipTransfer: vi.fn<(id: string) => Promise<void>>(),
  changeMemberRole: vi.fn<(...args: unknown[]) => Promise<void>>(),
  removeMember: vi.fn<(organizationId: string, userId: string) => Promise<void>>(),
  signOut: vi.fn<() => Promise<void>>(),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useRoute: () => ({ query: {} }),
  RouterLink: { template: '<a><slot /></a>' },
}))

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

vi.mock('@/lib/organization-admin-api', () => ({
  fetchMembers: mocks.fetchMembers,
  fetchInvitations: mocks.fetchInvitations,
  fetchPendingInvitations: mocks.fetchPendingInvitations,
  fetchPendingTransfers: mocks.fetchPendingTransfers,
  fetchDeletedOrganizations: mocks.fetchDeletedOrganizations,
  fetchCreationAllowance: mocks.fetchCreationAllowance,
  fetchAuditLog: mocks.fetchAuditLog,
  fetchLogoUrl: mocks.fetchLogoUrl,
  sendInvitation: mocks.sendInvitation,
  acceptInvitation: mocks.acceptInvitation,
  declineInvitation: mocks.declineInvitation,
  createOrganization: mocks.createOrganization,
  acceptOwnershipTransfer: mocks.acceptOwnershipTransfer,
  changeMemberRole: mocks.changeMemberRole,
  removeMember: mocks.removeMember,
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () =>
    reactive({
      loading: false,
      signOut: mocks.signOut,
      user: { id: 'u-me', email: 'me@example.com' },
    }),
}))

import CreateOrganizationView from '@/views/CreateOrganizationView.vue'
import InvitationsView from '@/views/InvitationsView.vue'
import MembersView from '@/views/MembersView.vue'
import NoOrganizationView from '@/views/NoOrganizationView.vue'
import OrganizationSettingsView from '@/views/OrganizationSettingsView.vue'
import { useMfaStore } from '@/stores/mfa'
import { useOrganizationsStore } from '@/stores/organizations'

function setRole(role: OrganizationRole | null): void {
  const organizations = useOrganizationsStore()

  organizations.memberships = role ? [{ id: 'org-1', name: 'Acme', role }] : []
  organizations.activeOrganizationId = role ? 'org-1' : null
}

function mountView<T extends object>(component: T) {
  return mount(component, {
    global: {
      plugins: [createVuetify()],
      stubs: {
        AppShell: { template: '<div><slot /></div>' },
        VDialog: { template: '<div><slot /></div>' },
      },
    },
    attachTo: document.body,
  })
}

function button(wrapper: ReturnType<typeof mountView>, text: string) {
  return wrapper
    .findAll('button, a')
    .find((node: DOMWrapper<Element>) => node.text().trim() === text)
}

const member = (userId: string, role: OrganizationRole, name: string): OrganizationMember => ({
  userId,
  name,
  email: `${name.toLowerCase()}@example.com`,
  role,
  joinedAt: '2026-01-02T00:00:00Z',
})

const pending = (id: string): PendingInvitation => ({
  id,
  organizationId: 'org-9',
  organizationName: 'Globex',
  organizationCreatedAt: '2026-01-01T00:00:00Z',
  role: 'member',
  invitedBy: 'boss@example.com',
  expiresAt: '2026-02-01T00:00:00Z',
})

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  document.body.innerHTML = ''
  mocks.replace.mockResolvedValue(undefined)
  mocks.fetchMembers.mockResolvedValue([
    member('u-owner', 'owner', 'Olive'),
    member('u-admin', 'admin', 'Adam'),
    member('u-me', 'member', 'Mia'),
  ])
  mocks.fetchInvitations.mockResolvedValue([])
  mocks.fetchPendingInvitations.mockResolvedValue([])
  mocks.fetchPendingTransfers.mockResolvedValue([])
  mocks.fetchDeletedOrganizations.mockResolvedValue([])
  mocks.fetchCreationAllowance.mockResolvedValue(0)
  mocks.fetchAuditLog.mockResolvedValue([])
  mocks.fetchLogoUrl.mockResolvedValue(null)
  mocks.sendInvitation.mockResolvedValue(undefined)
  mocks.changeMemberRole.mockResolvedValue(undefined)
  mocks.removeMember.mockResolvedValue(undefined)
  const mfa = useMfaStore()
  mfa.ensureFreshConfirmation = vi.fn<typeof mfa.ensureFreshConfirmation>(() =>
    Promise.resolve(true),
  )
})

describe('MembersView', () => {
  it('shows a member the list and a leave button, and nothing to manage', async () => {
    setRole('member')
    const wrapper = mountView(MembersView)
    await flushPromises()

    expect(wrapper.text()).toContain('Olive')
    expect(wrapper.text()).toContain('Adam')
    expect(wrapper.text()).toContain('you')
    expect(wrapper.text()).not.toContain('Invite someone')
    expect(wrapper.text()).not.toContain('Waiting to join')
    expect(wrapper.find('button[aria-label^="Remove"]').exists()).toBe(false)
    expect(button(wrapper, 'Make admin')).toBeUndefined()
    expect(button(wrapper, 'Leave this organization')).toBeTruthy()
    expect(mocks.fetchInvitations).not.toHaveBeenCalled()
  })

  it('lets an admin manage others, but never the owner or themselves', async () => {
    setRole('admin')
    const wrapper = mountView(MembersView)
    await flushPromises()

    expect(wrapper.text()).toContain('Invite someone')
    expect(
      wrapper.findAll('button[aria-label^="Remove"]').map((node) => node.attributes('aria-label')),
    ).toEqual(['Remove Adam'])
    expect(wrapper.text()).not.toContain('Remove Olive')
  })

  it('sends an invitation only for a valid address and clears the form after', async () => {
    setRole('owner')
    const wrapper = mountView(MembersView)
    await flushPromises()
    const submit = button(wrapper, 'Send invitation')!

    expect(submit.attributes('disabled')).toBeDefined()

    await wrapper.find('input[type="email"]').setValue('new@example.com')
    expect(submit.attributes('disabled')).toBeUndefined()
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mocks.sendInvitation).toHaveBeenCalledOnce()
    expect(mocks.sendInvitation.mock.calls[0]).toEqual(
      expect.arrayContaining(['org-1', 'new@example.com', 'member']),
    )
    expect((wrapper.find('input[type="email"]').element as HTMLInputElement).value).toBe('')
  })

  it('does not offer the owner a way to leave', async () => {
    setRole('owner')
    const wrapper = mountView(MembersView)
    await flushPromises()

    expect(button(wrapper, 'Leave this organization')).toBeUndefined()
  })

  it('shows a plain message when the list cannot be loaded', async () => {
    setRole('admin')
    mocks.fetchMembers.mockRejectedValue(new Error('select * from secret_table failed'))
    const wrapper = mountView(MembersView)
    await flushPromises()

    expect(wrapper.text()).toContain('That did not work. Try again in a moment.')
    expect(wrapper.text()).not.toContain('secret_table')
  })
})

describe('InvitationsView', () => {
  it('says so when there is nothing waiting', async () => {
    setRole('member')
    const wrapper = mountView(InvitationsView)
    await flushPromises()

    expect(wrapper.text()).toContain('You have no pending invitations.')
  })

  it('shows who invited you and what the role allows', async () => {
    setRole(null)
    mocks.fetchPendingInvitations.mockResolvedValue([pending('i1')])
    const wrapper = mountView(InvitationsView)
    await flushPromises()

    expect(wrapper.text()).toContain('Globex')
    expect(wrapper.text()).toContain('boss@example.com')
    expect(wrapper.text()).toContain('read-only')
  })

  it('accepts explicitly, switches to the new organization and goes to the overview', async () => {
    setRole(null)
    mocks.fetchPendingInvitations.mockResolvedValue([pending('i1')])
    mocks.acceptInvitation.mockResolvedValue('org-9')
    const organizations = useOrganizationsStore()
    organizations.memberships = [{ id: 'org-9', name: 'Globex', role: 'member' }]
    organizations.refresh = vi.fn<typeof organizations.refresh>(() => Promise.resolve())
    const wrapper = mountView(InvitationsView)
    await flushPromises()

    expect(mocks.acceptInvitation).not.toHaveBeenCalled()
    await button(wrapper, 'Accept')!.trigger('click')
    await flushPromises()

    expect(mocks.acceptInvitation).toHaveBeenCalledWith('i1')
    expect(organizations.activeOrganizationId).toBe('org-9')
    expect(mocks.replace).toHaveBeenCalledWith('/overview')
  })

  it('declines without joining', async () => {
    setRole(null)
    mocks.fetchPendingInvitations.mockResolvedValue([pending('i1')])
    mocks.declineInvitation.mockResolvedValue(undefined)
    const wrapper = mountView(InvitationsView)
    await flushPromises()

    await button(wrapper, 'Decline')!.trigger('click')
    await flushPromises()

    expect(mocks.declineInvitation).toHaveBeenCalledWith('i1')
    expect(mocks.acceptInvitation).not.toHaveBeenCalled()
    expect(mocks.replace).not.toHaveBeenCalled()
  })

  it('shows an ownership request and only accepts on a click', async () => {
    setRole('admin')
    mocks.fetchPendingTransfers.mockResolvedValue([
      {
        organizationId: 'org-1',
        organizationName: 'Acme',
        fromEmail: 'olive@example.com',
        expiresAt: '2026-02-01T00:00:00Z',
      },
    ])
    mocks.acceptOwnershipTransfer.mockResolvedValue(undefined)
    const wrapper = mountView(InvitationsView)
    await flushPromises()

    expect(wrapper.text()).toContain('Ownership requests')
    expect(mocks.acceptOwnershipTransfer).not.toHaveBeenCalled()
    await button(wrapper, 'Accept ownership')!.trigger('click')
    await flushPromises()

    expect(mocks.acceptOwnershipTransfer).toHaveBeenCalledWith('org-1')
  })
})

describe('CreateOrganizationView', () => {
  it('explains that creation is not allowed and keeps the form disabled', async () => {
    setRole(null)
    mocks.fetchCreationAllowance.mockResolvedValue(0)
    const wrapper = mountView(CreateOrganizationView)
    await flushPromises()

    expect(wrapper.text()).toContain('not set up to create organizations')
    expect(button(wrapper, 'Create organization')!.attributes('disabled')).toBeDefined()
    expect(wrapper.find('input').attributes('disabled')).toBeDefined()
  })

  it('creates, selects the new organization and goes to the overview', async () => {
    setRole(null)
    mocks.fetchCreationAllowance.mockResolvedValue(1)
    mocks.createOrganization.mockResolvedValue('org-new')
    const organizations = useOrganizationsStore()
    organizations.memberships = [{ id: 'org-new', name: 'Fresh', role: 'owner' }]
    organizations.refresh = vi.fn<typeof organizations.refresh>(() => Promise.resolve())
    const wrapper = mountView(CreateOrganizationView)
    await flushPromises()

    expect(button(wrapper, 'Create organization')!.attributes('disabled')).toBeDefined()
    await wrapper.find('input').setValue('Fresh')
    expect(button(wrapper, 'Create organization')!.attributes('disabled')).toBeUndefined()
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mocks.createOrganization).toHaveBeenCalledWith('Fresh')
    expect(organizations.activeOrganizationId).toBe('org-new')
    expect(mocks.replace).toHaveBeenCalledWith('/overview')
  })
})

describe('NoOrganizationView', () => {
  it('links to invitations only when there are some, and to creation only when allowed', async () => {
    setRole(null)
    const plain = mountView(NoOrganizationView)
    await flushPromises()

    expect(button(plain, 'Review invitations')).toBeUndefined()
    expect(button(plain, 'Create an organization')).toBeUndefined()
    expect(button(plain, 'Check again')).toBeTruthy()

    document.body.innerHTML = ''
    setActivePinia(createPinia())
    setRole(null)
    mocks.fetchPendingInvitations.mockResolvedValue([pending('i1'), pending('i2')])
    mocks.fetchCreationAllowance.mockResolvedValue(1)
    const rich = mountView(NoOrganizationView)
    await flushPromises()

    expect(rich.text()).toContain('You have 2 invitations waiting.')
    expect(button(rich, 'Review invitations')).toBeTruthy()
    expect(button(rich, 'Create an organization')).toBeTruthy()
  })

  it('signs out and returns to the start', async () => {
    setRole(null)
    mocks.signOut.mockResolvedValue(undefined)
    const wrapper = mountView(NoOrganizationView)
    await flushPromises()

    await button(wrapper, 'Sign out')!.trigger('click')
    await flushPromises()

    expect(mocks.signOut).toHaveBeenCalledOnce()
    expect(mocks.replace).toHaveBeenCalledWith('/')
  })
})

describe('OrganizationSettingsView', () => {
  it('is read-only for an admin: no rename, transfer, logo or delete', async () => {
    setRole('admin')
    const wrapper = mountView(OrganizationSettingsView)
    await flushPromises()

    expect(wrapper.text()).toContain('Only the owner can change these details.')
    expect(wrapper.find('input').attributes('disabled')).toBeDefined()
    expect(button(wrapper, 'Save name')).toBeUndefined()
    expect(button(wrapper, 'Upload logo')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Transfer ownership')
    expect(wrapper.text()).not.toContain('Delete this organization')
    expect(wrapper.text()).toContain('Recent changes')
  })

  it('shows a member only the name, with no audit trail', async () => {
    setRole('member')
    const wrapper = mountView(OrganizationSettingsView)
    await flushPromises()

    expect(wrapper.text()).not.toContain('Recent changes')
    expect(mocks.fetchAuditLog).not.toHaveBeenCalled()
    expect(button(wrapper, 'Delete organization')).toBeUndefined()
  })

  it('gives the owner every panel', async () => {
    setRole('owner')
    const wrapper = mountView(OrganizationSettingsView)
    await flushPromises()

    expect(button(wrapper, 'Upload logo')).toBeTruthy()
    expect(wrapper.text()).toContain('Transfer ownership')
    expect(wrapper.text()).toContain('Delete this organization')
    expect(wrapper.text()).toContain('Recent changes')
  })

  it('only enables the delete button once the exact name is typed', async () => {
    setRole('owner')
    const wrapper = mountView(OrganizationSettingsView)
    await flushPromises()

    await button(wrapper, 'Delete organization')!.trigger('click')
    const confirm = button(wrapper, 'Delete')!
    const inputs = wrapper.findAll('input')
    const typed = inputs[inputs.length - 1]!

    expect(confirm.attributes('disabled')).toBeDefined()
    await typed.setValue('Acm')
    expect(confirm.attributes('disabled')).toBeDefined()
    await typed.setValue('acme')
    expect(confirm.attributes('disabled')).toBeUndefined()
  })

  it('pages the recent changes eight at a time, fetching older ones on demand', async () => {
    const entry = (id: number) => ({
      id,
      createdAt: '2026-01-02T10:00:00Z',
      action: 'member_joined',
      actorEmail: 'olive@example.com',
      actorRole: 'owner',
      targetEmail: null,
      detail: {},
    })

    mocks.fetchAuditLog.mockResolvedValueOnce(Array.from({ length: 50 }, (_, i) => entry(100 - i)))
    setRole('owner')
    const wrapper = mountView(OrganizationSettingsView)
    await flushPromises()

    expect(wrapper.findAll('.audit-entry')).toHaveLength(8)
    expect(wrapper.find('.audit-pager__range').text()).toBe('1–8')
    expect(wrapper.find('button[aria-label="Newer changes"]').attributes('disabled')).toBeDefined()

    await wrapper.find('button[aria-label="Older changes"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('.audit-pager__range').text()).toBe('9–16')
    expect(mocks.fetchAuditLog).toHaveBeenCalledTimes(1)
  })

  it('refuses a file that is not an SVG', async () => {
    setRole('owner')
    const wrapper = mountView(OrganizationSettingsView)
    await flushPromises()
    const upload = wrapper.find('input[type="file"]')
    const text = new File(['hello'], 'logo.png', { type: 'image/png' })

    Object.defineProperty(upload.element, 'files', { value: [text], configurable: true })
    await upload.trigger('change')
    await flushPromises()

    expect(wrapper.text()).toContain('The logo must be an SVG file.')
    expect(useMfaStore().ensureFreshConfirmation).not.toHaveBeenCalled()
  })

  it('refuses an oversized logo before anything is sent', async () => {
    setRole('owner')
    const wrapper = mountView(OrganizationSettingsView)
    await flushPromises()
    const upload = wrapper.find('input[type="file"]')
    const big = new File([new Uint8Array(101 * 1024)], 'logo.svg', { type: 'image/svg+xml' })

    Object.defineProperty(upload.element, 'files', { value: [big], configurable: true })
    await upload.trigger('change')
    await flushPromises()

    expect(wrapper.text()).toContain('The logo must be smaller than 100 KB.')
    expect(useMfaStore().ensureFreshConfirmation).not.toHaveBeenCalled()
  })
})
