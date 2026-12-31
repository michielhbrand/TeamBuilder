import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import { reactive } from 'vue'

const mocks = vi.hoisted(() => ({
  replace: vi.fn<(to: unknown) => Promise<void>>(),
  signOut: vi.fn<() => Promise<void>>(),
  route: { query: {} as Record<string, unknown> },
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useRoute: () => mocks.route,
  RouterLink: { template: '<a><slot /></a>' },
}))

vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn<() => Promise<unknown>>() } },
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () =>
    reactive({ loading: false, signOut: mocks.signOut, user: { email: 'a@b.com' } }),
}))

import MfaChallengeView from '@/views/MfaChallengeView.vue'
import MfaSetupView from '@/views/MfaSetupView.vue'
import StepUpDialog from '@/components/StepUpDialog.vue'
import { useMfaStore } from '@/stores/mfa'

function mountWith<T extends object>(component: T) {
  return mount(component, {
    global: {
      plugins: [createVuetify()],
      stubs: {
        AuthShell: { template: '<div><slot /></div>' },
        VDialog: { template: '<div><slot /></div>' },
      },
    },
    attachTo: document.body,
  })
}

function input(wrapper: ReturnType<typeof mountWith>): HTMLInputElement {
  const element = wrapper.find('input')

  if (!element.exists()) {
    throw new Error('code input not found')
  }

  return element.element as HTMLInputElement
}

describe('MfaChallengeView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.route.query = {}
    mocks.replace.mockResolvedValue(undefined)
    mocks.signOut.mockResolvedValue(undefined)
  })

  it('confirms the code and goes to a safe redirect', async () => {
    const mfa = useMfaStore()
    mfa.loaded = true
    mfa.challenge = vi.fn<typeof mfa.challenge>(() => Promise.resolve(true))
    mocks.route.query = { redirect: '/boards' }
    const wrapper = mountWith(MfaChallengeView)

    await wrapper.find('input').setValue('123456')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mfa.challenge).toHaveBeenCalledWith('123456')
    expect(mocks.replace).toHaveBeenCalledWith('/boards')
  })

  it('refuses to redirect to another site', async () => {
    const mfa = useMfaStore()
    mfa.loaded = true
    mfa.challenge = vi.fn<typeof mfa.challenge>(() => Promise.resolve(true))
    mocks.route.query = { redirect: 'https://evil.example/' }
    const wrapper = mountWith(MfaChallengeView)

    await wrapper.find('input').setValue('123456')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mocks.replace).toHaveBeenCalledWith('/overview')
  })

  it('clears the field and stays when the code is wrong', async () => {
    const mfa = useMfaStore()
    mfa.loaded = true
    mfa.challenge = vi.fn<typeof mfa.challenge>(() => Promise.resolve(false))
    const wrapper = mountWith(MfaChallengeView)

    await wrapper.find('input').setValue('000000')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mocks.replace).not.toHaveBeenCalled()
    expect(input(wrapper).value).toBe('')
  })

  it('shows the store error', async () => {
    const mfa = useMfaStore()
    mfa.loaded = true
    const wrapper = mountWith(MfaChallengeView)

    mfa.error = 'That code is not correct.'
    await flushPromises()

    expect(wrapper.text()).toContain('That code is not correct.')
  })

  it('keeps the confirm button disabled until six digits are typed', async () => {
    const mfa = useMfaStore()
    mfa.loaded = true
    const wrapper = mountWith(MfaChallengeView)
    const button = () => wrapper.find('button[type="submit"]')

    expect(button().attributes('disabled')).toBeDefined()
    await wrapper.find('input').setValue('12345')
    expect(button().attributes('disabled')).toBeDefined()
    await wrapper.find('input').setValue('123456')
    expect(button().attributes('disabled')).toBeUndefined()
  })

  it('lets the person sign out instead', async () => {
    const mfa = useMfaStore()
    mfa.loaded = true
    const wrapper = mountWith(MfaChallengeView)

    await wrapper
      .findAll('button')
      .find((item) => item.text() === 'Sign out')
      ?.trigger('click')
    await flushPromises()

    expect(mocks.signOut).toHaveBeenCalledOnce()
    expect(mocks.replace).toHaveBeenCalledWith('/')
  })
})

describe('MfaSetupView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.replace.mockResolvedValue(undefined)
    mocks.signOut.mockResolvedValue(undefined)
  })

  function prepared() {
    const mfa = useMfaStore()
    mfa.loaded = true
    mfa.ensureLoaded = vi.fn<typeof mfa.ensureLoaded>(() => Promise.resolve())
    mfa.startEnrollment = vi.fn<typeof mfa.startEnrollment>(() => Promise.resolve(true))
    mfa.cancelEnrollment = vi.fn<typeof mfa.cancelEnrollment>(() => Promise.resolve())

    return mfa
  }

  it('starts an enrolment when it opens', async () => {
    const mfa = prepared()

    mountWith(MfaSetupView)
    await flushPromises()

    expect(mfa.startEnrollment).toHaveBeenCalledOnce()
  })

  it('shows the QR code only when it is an inline SVG image', async () => {
    const mfa = prepared()
    mfa.enrollment = {
      factorId: 'f',
      qrCode: 'data:image/svg+xml;utf8,<svg></svg>',
      secret: 'SECRETKEY',
    }
    const wrapper = mountWith(MfaSetupView)
    await flushPromises()

    expect(wrapper.find('img').attributes('src')).toContain('data:image/svg+xml;charset=utf-8,')
    expect(wrapper.text()).toContain('SECRETKEY')

    mfa.enrollment = { factorId: 'f', qrCode: 'https://evil.example/x.svg', secret: 'SECRETKEY' }
    await flushPromises()

    expect(wrapper.find('img').exists()).toBe(false)

    mfa.enrollment = { factorId: 'f', qrCode: 'javascript:alert(1)', secret: 'SECRETKEY' }
    await flushPromises()

    expect(wrapper.find('img').exists()).toBe(false)
  })

  it('confirms the code and continues to the app', async () => {
    const mfa = prepared()
    mfa.enrollment = { factorId: 'f', qrCode: 'data:image/svg+xml;utf8,<svg></svg>', secret: 'S' }
    mfa.confirmEnrollment = vi.fn<typeof mfa.confirmEnrollment>(() => Promise.resolve(true))
    const wrapper = mountWith(MfaSetupView)
    await flushPromises()

    await wrapper.find('input').setValue('654321')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mfa.confirmEnrollment).toHaveBeenCalledWith('654321')
    expect(mocks.replace).toHaveBeenCalledWith('/overview')
  })

  it('stays on the page and clears the field when the code is wrong', async () => {
    const mfa = prepared()
    mfa.enrollment = { factorId: 'f', qrCode: 'data:image/svg+xml;utf8,<svg></svg>', secret: 'S' }
    mfa.confirmEnrollment = vi.fn<typeof mfa.confirmEnrollment>(() => Promise.resolve(false))
    const wrapper = mountWith(MfaSetupView)
    await flushPromises()

    await wrapper.find('input').setValue('000000')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mocks.replace).not.toHaveBeenCalled()
    expect(input(wrapper).value).toBe('')
  })

  it('cannot be submitted before an enrolment exists', async () => {
    prepared()
    const wrapper = mountWith(MfaSetupView)
    await flushPromises()
    await wrapper.find('input').setValue('123456')

    expect(wrapper.find('button[type="submit"]').attributes('disabled')).toBeDefined()
  })

  it('removes the half-finished authenticator when the page is left', async () => {
    const mfa = prepared()
    mfa.enrollment = { factorId: 'f', qrCode: 'data:image/svg+xml;utf8,<svg></svg>', secret: 'S' }
    const wrapper = mountWith(MfaSetupView)
    await flushPromises()

    wrapper.unmount()

    expect(mfa.cancelEnrollment).toHaveBeenCalledOnce()
  })

  it('keeps a finished authenticator when the page is left after success', async () => {
    const mfa = prepared()
    mfa.enrollment = { factorId: 'f', qrCode: 'data:image/svg+xml;utf8,<svg></svg>', secret: 'S' }
    mfa.confirmEnrollment = vi.fn<typeof mfa.confirmEnrollment>(() => {
      mfa.enrollment = null
      return Promise.resolve(true)
    })
    const wrapper = mountWith(MfaSetupView)
    await flushPromises()
    await wrapper.find('input').setValue('654321')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    wrapper.unmount()

    expect(mfa.cancelEnrollment).not.toHaveBeenCalled()
  })
})

describe('StepUpDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('confirms and closes through the store', async () => {
    const mfa = useMfaStore()
    mfa.stepUpOpen = true
    mfa.confirmStepUp = vi.fn<typeof mfa.confirmStepUp>(() => Promise.resolve(true))
    const wrapper = mountWith(StepUpDialog)

    await wrapper.find('input').setValue('123456')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mfa.confirmStepUp).toHaveBeenCalledWith('123456')
  })

  it('clears the field after a wrong code and stays open', async () => {
    const mfa = useMfaStore()
    mfa.stepUpOpen = true
    mfa.confirmStepUp = vi.fn<typeof mfa.confirmStepUp>(() => Promise.resolve(false))
    const wrapper = mountWith(StepUpDialog)

    await wrapper.find('input').setValue('000000')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(input(wrapper).value).toBe('')
    expect(mfa.stepUpOpen).toBe(true)
  })

  it('cancels through the store', async () => {
    const mfa = useMfaStore()
    mfa.stepUpOpen = true
    mfa.cancelStepUp = vi.fn<typeof mfa.cancelStepUp>()
    const wrapper = mountWith(StepUpDialog)

    await wrapper
      .findAll('button')
      .find((item) => item.text() === 'Cancel')
      ?.trigger('click')

    expect(mfa.cancelStepUp).toHaveBeenCalledOnce()
  })
})
