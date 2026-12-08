import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { Organization } from '@/types/organization'

const mocks = vi.hoisted(() => ({
  fetchMemberships: vi.fn<() => Promise<Organization[]>>(),
}))

vi.mock('@/lib/organizations-api', () => ({ fetchMemberships: mocks.fetchMemberships }))

import { useOrganizationsStore } from '@/stores/organizations'

const engineering: Organization = { id: 'org-engineering', name: 'Engineering', role: 'owner' }
const design: Organization = { id: 'org-design', name: 'Design', role: 'member' }

describe('organizations store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.localStorage.clear()
    vi.clearAllMocks()
    mocks.fetchMemberships.mockResolvedValue([design, engineering])
  })

  it('loads memberships and selects the first organization', async () => {
    const organizations = useOrganizationsStore()

    await organizations.initialize()

    expect(mocks.fetchMemberships).toHaveBeenCalledOnce()
    expect(organizations.memberships).toEqual([design, engineering])
    expect(organizations.activeOrganizationId).toBe('org-design')
    expect(organizations.activeOrganization).toEqual(design)
    expect(organizations.hasOrganization).toBe(true)
    expect(organizations.initialized).toBe(true)
    expect(window.localStorage.getItem('teambuilder.activeOrganizationId')).toBe('org-design')
  })

  it('keeps a stored organization when the user still belongs to it', async () => {
    window.localStorage.setItem('teambuilder.activeOrganizationId', 'org-engineering')
    const organizations = useOrganizationsStore()

    await organizations.initialize()

    expect(organizations.activeOrganizationId).toBe('org-engineering')
    expect(organizations.activeOrganization).toEqual(engineering)
  })

  it('falls back to the first organization when the stored one is gone', async () => {
    window.localStorage.setItem('teambuilder.activeOrganizationId', 'org-removed')
    const organizations = useOrganizationsStore()

    await organizations.initialize()

    expect(organizations.activeOrganizationId).toBe('org-design')
    expect(window.localStorage.getItem('teambuilder.activeOrganizationId')).toBe('org-design')
  })

  it('only switches to a known organization', async () => {
    const organizations = useOrganizationsStore()
    await organizations.initialize()

    expect(organizations.setActiveOrganization('org-engineering')).toBe(true)
    expect(organizations.activeOrganizationId).toBe('org-engineering')
    expect(organizations.setActiveOrganization('org-unknown')).toBe(false)
    expect(organizations.activeOrganizationId).toBe('org-engineering')
  })

  it('refreshes memberships without refetching through initialize', async () => {
    const organizations = useOrganizationsStore()
    await organizations.initialize()
    mocks.fetchMemberships.mockResolvedValue([engineering])

    await organizations.refresh()

    expect(mocks.fetchMemberships).toHaveBeenCalledTimes(2)
    expect(organizations.memberships).toEqual([engineering])
    expect(organizations.activeOrganizationId).toBe('org-engineering')
  })

  it('reports an error and stays uninitialized when loading fails', async () => {
    mocks.fetchMemberships.mockRejectedValue(new Error('memberships unavailable'))
    const organizations = useOrganizationsStore()

    await organizations.initialize()

    expect(organizations.error).toBe('memberships unavailable')
    expect(organizations.initialized).toBe(false)
    expect(organizations.memberships).toEqual([])
    expect(organizations.activeOrganizationId).toBeNull()
  })

  it('clears memberships and the stored selection on reset', async () => {
    const organizations = useOrganizationsStore()
    await organizations.initialize()

    organizations.reset()

    expect(organizations.memberships).toEqual([])
    expect(organizations.activeOrganizationId).toBeNull()
    expect(organizations.initialized).toBe(false)
    expect(window.localStorage.getItem('teambuilder.activeOrganizationId')).toBeNull()
  })
})
