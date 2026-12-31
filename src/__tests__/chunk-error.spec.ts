import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import { reactive } from 'vue'
import {
  OPEN_FAILED_MESSAGE,
  RELOAD_FLAG,
  isStaleBuildError,
  shouldReloadForNewVersion,
} from '@/lib/chunk-error'

const mocks = vi.hoisted(() => ({
  replace: vi.fn<(to: unknown) => Promise<void>>(),
  signIn: vi.fn<(email: string, password: string) => Promise<boolean>>(),
  route: { query: {} as Record<string, unknown> },
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useRoute: () => mocks.route,
  RouterLink: { template: '<a><slot /></a>' },
}))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () =>
    reactive({ loading: false, error: null, clearError: () => {}, signIn: mocks.signIn }),
}))

import LoginView from '@/views/LoginView.vue'

function memory(): Pick<Storage, 'getItem' | 'setItem'> & { data: Record<string, string> } {
  const data: Record<string, string> = {}

  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value
    },
  }
}

describe('isStaleBuildError', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x.example/assets/OverviewView-abc.js',
    'error loading dynamically imported module',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/x.css',
    'Loading chunk 12 failed.',
  ])('recognizes %s', (message) => {
    expect(isStaleBuildError(new Error(message))).toBe(true)
    expect(isStaleBuildError(message)).toBe(true)
  })

  it.each([
    new Error('Invalid login credentials'),
    new Error('Network request failed'),
    'something else',
    undefined,
    null,
    42,
  ])('does not treat %s as a stale build', (value) => {
    expect(isStaleBuildError(value)).toBe(false)
  })
})

describe('shouldReloadForNewVersion', () => {
  const stale = new Error('Failed to fetch dynamically imported module')

  it('reloads once, then stops, so a real outage cannot cause a reload loop', () => {
    const storage = memory()

    expect(shouldReloadForNewVersion(stale, storage)).toBe(true)
    expect(storage.data[RELOAD_FLAG]).toBe('1')
    expect(shouldReloadForNewVersion(stale, storage)).toBe(false)
  })

  it('never reloads for an unrelated error', () => {
    const storage = memory()

    expect(shouldReloadForNewVersion(new Error('boom'), storage)).toBe(false)
    expect(storage.data[RELOAD_FLAG]).toBeUndefined()
  })

  it('does not reload when storage is unavailable, rather than risk a loop', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }

    expect(shouldReloadForNewVersion(stale, broken)).toBe(false)
  })
})

describe('LoginView when the workspace cannot open', () => {
  function mountLogin() {
    setActivePinia(createPinia())

    return mount(LoginView, {
      global: {
        plugins: [createVuetify()],
        stubs: {
          AuthShell: { template: '<div><slot /></div>' },
          'router-link': { template: '<a><slot /></a>' },
        },
      },
      attachTo: document.body,
    })
  }

  async function submit(wrapper: ReturnType<typeof mountLogin>) {
    await wrapper.find('input[type="email"]').setValue('gone@example.com')
    await wrapper.find('input[autocomplete="current-password"]').setValue('Str0ng!Passw0rd#1')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
  }

  it('tells the person instead of staying silent', async () => {
    mocks.signIn.mockResolvedValue(true)
    mocks.replace.mockRejectedValue(new Error('Failed to fetch dynamically imported module'))
    const wrapper = mountLogin()

    await submit(wrapper)

    expect(wrapper.text()).toContain(OPEN_FAILED_MESSAGE)
  })

  it('shows nothing extra when the next screen opens', async () => {
    mocks.signIn.mockResolvedValue(true)
    mocks.replace.mockResolvedValue(undefined)
    const wrapper = mountLogin()

    await submit(wrapper)

    expect(wrapper.text()).not.toContain(OPEN_FAILED_MESSAGE)
    expect(mocks.replace).toHaveBeenCalledWith('/overview')
  })

  it('does not try to open anything when the password was wrong', async () => {
    mocks.replace.mockClear()
    mocks.signIn.mockResolvedValue(false)
    const wrapper = mountLogin()

    await submit(wrapper)

    expect(mocks.replace).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain(OPEN_FAILED_MESSAGE)
  })
})
