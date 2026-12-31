import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import ApplicantDrawer from '@/components/ApplicantDrawer.vue'
import { READ_ONLY_REASON } from '@/lib/use-permissions'
import { useApplicantActivityStore } from '@/stores/applicant-activity'
import { useApplicantsStore } from '@/stores/applicants'
import { useBoardsStore } from '@/stores/boards'
import { useFitStore } from '@/stores/fit'
import { useOrganizationsStore } from '@/stores/organizations'
import type { OrganizationRole } from '@/types/organization'
import type { Candidate } from '@/types/pipeline'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

const steps = [
  { id: 'applied', name: 'Applied', position: 0 },
  { id: 'screening', name: 'Screening', position: 1 },
]

function seed(): void {
  const candidate: Candidate = {
    id: 'c1',
    boardId: 'b1',
    name: 'Zanele Khumalo',
    email: 'zanele@example.com',
    phone: '',
    currentRole: 'Software engineer',
    remChannel: '',
    salaryBand: '',
    noticePeriodMonths: 0,
    salaryExpectationCents: 0,
    favorite: false,
    stepId: 'applied',
    status: 'active',
    appliedAt: '2026-11-01T00:00:00.000Z',
    stepEnteredAt: '2026-11-05T00:00:00.000Z',
    education: [],
    experience: [],
    skills: [],
  }

  useBoardsStore().boards = [
    {
      id: 'b1',
      name: 'Senior Frontend Engineer',
      department: 'Engineering',
      openPositions: 1,
      deadline: '2026-12-01',
      openedAt: '2026-01-01T00:00:00.000Z',
      steps,
      candidates: [candidate],
    },
  ]
}

function setRole(role: OrganizationRole): void {
  const organizations = useOrganizationsStore()

  organizations.memberships = [{ id: 'org-1', name: 'Test Org', role }]
  organizations.activeOrganizationId = 'org-1'
}

function mountDrawer() {
  return mount(ApplicantDrawer, {
    props: { modelValue: true, candidateId: 'c1' },
    global: {
      plugins: [createVuetify()],
      stubs: {
        teleport: true,
        VDialog: { template: '<div><slot /></div>' },
        VNavigationDrawer: { template: '<div><slot /></div>' },
      },
    },
    attachTo: document.body,
  })
}

function setup(role: OrganizationRole) {
  setActivePinia(createPinia())
  setRole(role)
  seed()
  vi.spyOn(useApplicantActivityStore(), 'loadEvents').mockResolvedValue(undefined)
  vi.spyOn(useApplicantActivityStore(), 'loadNotes').mockResolvedValue(undefined)
  vi.spyOn(useFitStore(), 'load').mockResolvedValue(undefined)
}

describe('ApplicantDrawer permissions', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('makes every profile field read-only for a member', async () => {
    setup('member')
    const wrapper = mountDrawer()
    await flushPromises()

    const fields = wrapper.findAll('.applicant-fields input')

    expect(fields.length).toBeGreaterThanOrEqual(8)
    expect(fields.every((field) => field.attributes('readonly') !== undefined)).toBe(true)
  })

  it('keeps the profile fields editable for an admin', async () => {
    setup('admin')
    const wrapper = mountDrawer()
    await flushPromises()

    const fields = wrapper.findAll('.applicant-fields input')

    expect(fields.every((field) => field.attributes('readonly') === undefined)).toBe(true)
  })

  it('does not save an edit a member types anyway', async () => {
    setup('member')
    const store = useApplicantsStore()
    const update = vi.spyOn(store, 'updateCandidateField')
    const wrapper = mountDrawer()
    await flushPromises()

    await wrapper.find('.applicant-fields input').setValue('Someone Else')
    await flushPromises()

    expect(wrapper.find('.applicant-fields input').attributes('readonly')).toBeDefined()
    expect(update).not.toHaveBeenCalled()
  })

  it('disables the note composer, the favorite star and delete for a member', async () => {
    setup('member')
    const toggle = vi.spyOn(useApplicantsStore(), 'toggleFavorite')
    const wrapper = mountDrawer()
    await flushPromises()

    const composer = wrapper.get('textarea[aria-label="Note"]')
    const star = wrapper.get('button[aria-label="Add to favorites"]')
    const addNote = wrapper.findAll('button').find((node) => node.text() === 'Add note')!

    expect(composer.attributes('disabled')).toBeDefined()
    expect(composer.attributes('title')).toBe(READ_ONLY_REASON)
    expect(addNote.attributes('disabled')).toBeDefined()
    expect(star.attributes('disabled')).toBeDefined()
    await star.trigger('click')
    expect(toggle).not.toHaveBeenCalled()
  })

  it('keeps Add note disabled and saves nothing when a member has a draft', async () => {
    setup('member')
    const addNote = vi.spyOn(useApplicantActivityStore(), 'addNote').mockResolvedValue(true)
    const wrapper = mountDrawer()
    await flushPromises()
    const vm = wrapper.vm as unknown as { noteDraft: string; addNote: () => Promise<void> }

    vm.noteDraft = 'A draft note'
    await nextTick()
    const button = wrapper.findAll('button').find((node) => node.text() === 'Add note')!

    expect(button.attributes('disabled')).toBeDefined()
    await vm.addNote()
    expect(addNote).not.toHaveBeenCalled()
  })

  it('lets an admin with a draft add the note', async () => {
    setup('admin')
    const addNote = vi.spyOn(useApplicantActivityStore(), 'addNote').mockResolvedValue(true)
    const wrapper = mountDrawer()
    await flushPromises()
    const vm = wrapper.vm as unknown as { noteDraft: string; addNote: () => Promise<void> }

    vm.noteDraft = 'A draft note'
    await nextTick()
    const button = wrapper.findAll('button').find((node) => node.text() === 'Add note')!

    expect(button.attributes('disabled')).toBeUndefined()
    await vm.addNote()
    expect(addNote).toHaveBeenCalledWith('c1', 'A draft note')
  })

  it.each(['admin', 'owner'] as const)(
    'lets the %s role write notes and favorite',
    async (role) => {
      setup(role)
      const wrapper = mountDrawer()
      await flushPromises()

      expect(wrapper.get('textarea[aria-label="Note"]').attributes('disabled')).toBeUndefined()
      expect(
        wrapper.get('button[aria-label="Add to favorites"]').attributes('disabled'),
      ).toBeUndefined()
    },
  )

  it('lets a member read every tab', async () => {
    setup('member')
    const wrapper = mountDrawer()
    await flushPromises()

    expect(wrapper.text()).toContain('Overview')
    expect(wrapper.text()).toContain('Career')
    expect(wrapper.text()).toContain('Activity')
  })
})
