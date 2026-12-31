import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '@/lib/mfa-api'
import { supabase } from '@/lib/supabase'
import {
  authenticatorConfirmedAt,
  authenticatorName,
  friendlyMfaError,
  isRecentlyConfirmed,
  mfaStepFor,
  parseCode,
  type AssuranceLevel,
  type MfaFactor,
} from '@/lib/mfa'

function messageOf(caught: unknown): string {
  if (caught instanceof Error) {
    return caught.message
  }

  return typeof caught === 'string' ? caught : ''
}

export const useMfaStore = defineStore('mfa', () => {
  const currentLevel = ref<AssuranceLevel | null>(null)
  const nextLevel = ref<AssuranceLevel | null>(null)
  const required = ref(false)
  const factors = ref<MfaFactor[]>([])
  const loaded = ref(false)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const enrollment = ref<api.Enrollment | null>(null)
  const stepUpOpen = ref(false)
  let stepUpWaiter: ((confirmed: boolean) => void) | null = null
  let pendingLoad: Promise<void> | null = null

  const step = computed(() =>
    mfaStepFor({
      currentLevel: currentLevel.value,
      nextLevel: nextLevel.value,
      required: required.value,
    }),
  )
  const verifiedFactors = computed(() => factors.value.filter((item) => item.status === 'verified'))

  async function load(): Promise<void> {
    loading.value = true
    error.value = null

    try {
      const [assurance, list, isRequired] = await Promise.all([
        api.fetchAssurance(),
        api.fetchFactors(),
        // If the setting cannot be read, assume it is required: this only decides what the screen
        // shows, and showing setup too often is the safe mistake.
        api.fetchMfaRequired().catch(() => true),
      ])

      currentLevel.value = assurance.currentLevel
      nextLevel.value = assurance.nextLevel
      factors.value = list
      required.value = isRequired
      loaded.value = true
    } catch (caught) {
      error.value = friendlyMfaError(messageOf(caught))
    } finally {
      loading.value = false
    }
  }

  function refresh(): Promise<void> {
    pendingLoad ??= load().finally(() => {
      pendingLoad = null
    })

    return pendingLoad
  }

  async function ensureLoaded(): Promise<void> {
    if (!loaded.value) {
      await refresh()
    }
  }

  async function startEnrollment(): Promise<boolean> {
    error.value = null
    loading.value = true

    try {
      // An abandoned attempt would otherwise stay on the account as an unusable authenticator.
      for (const stale of factors.value.filter((item) => item.status === 'unverified')) {
        await api.removeFactor(stale.id).catch(() => undefined)
      }

      enrollment.value = await api.enrollTotp(authenticatorName(new Date()))
      return true
    } catch (caught) {
      error.value = friendlyMfaError(messageOf(caught))
      return false
    } finally {
      loading.value = false
    }
  }

  async function confirmEnrollment(code: string): Promise<boolean> {
    const parsed = parseCode(code)

    if (!parsed) {
      error.value = 'Enter the 6 digit code from your authenticator app.'
      return false
    }

    if (!enrollment.value) {
      error.value = 'Start again to get a new QR code.'
      return false
    }

    error.value = null
    loading.value = true

    try {
      await api.verifyCode(enrollment.value.factorId, parsed)
      enrollment.value = null
    } catch (caught) {
      error.value = friendlyMfaError(messageOf(caught))
      loading.value = false
      return false
    }

    loading.value = false
    await refresh()
    return true
  }

  async function cancelEnrollment(): Promise<void> {
    const pending = enrollment.value

    enrollment.value = null
    error.value = null

    if (pending) {
      await api.removeFactor(pending.factorId).catch(() => undefined)
      await refresh()
    }
  }

  async function challenge(code: string): Promise<boolean> {
    const parsed = parseCode(code)
    const factor = verifiedFactors.value[0]

    if (!parsed) {
      error.value = 'Enter the 6 digit code from your authenticator app.'
      return false
    }

    if (!factor) {
      error.value = 'No authenticator was found for this account.'
      return false
    }

    error.value = null
    loading.value = true

    try {
      await api.verifyCode(factor.id, parsed)
    } catch (caught) {
      error.value = friendlyMfaError(messageOf(caught))
      loading.value = false
      return false
    }

    loading.value = false
    await refresh()
    return true
  }

  // Sensitive actions ask for a code confirmed in the last five minutes. The database checks the
  // same thing itself; this only decides whether to show the prompt first.
  async function ensureFreshConfirmation(): Promise<boolean> {
    await ensureLoaded()

    if (!required.value || verifiedFactors.value.length === 0) {
      return true
    }

    const { data } = await supabase.auth.getSession()

    if (isRecentlyConfirmed(authenticatorConfirmedAt(data.session?.access_token), Date.now())) {
      return true
    }

    return new Promise<boolean>((resolve) => {
      stepUpWaiter?.(false)
      stepUpWaiter = resolve
      error.value = null
      stepUpOpen.value = true
    })
  }

  async function confirmStepUp(code: string): Promise<boolean> {
    const confirmed = await challenge(code)

    if (!confirmed) {
      return false
    }

    stepUpOpen.value = false
    stepUpWaiter?.(true)
    stepUpWaiter = null
    return true
  }

  function cancelStepUp(): void {
    stepUpOpen.value = false
    error.value = null
    stepUpWaiter?.(false)
    stepUpWaiter = null
  }

  async function removeAuthenticator(id: string): Promise<boolean> {
    const target = factors.value.find((item) => item.id === id)

    if (!target) {
      return false
    }

    if (required.value && target.status === 'verified' && verifiedFactors.value.length <= 1) {
      error.value = 'You need at least one authenticator. Add another one before removing this one.'
      return false
    }

    if (!(await ensureFreshConfirmation())) {
      return false
    }

    error.value = null
    loading.value = true

    try {
      await api.removeFactor(id)
    } catch (caught) {
      error.value = friendlyMfaError(messageOf(caught))
      loading.value = false
      return false
    }

    loading.value = false
    await refresh()
    return true
  }

  function reset(): void {
    stepUpWaiter?.(false)
    stepUpWaiter = null
    pendingLoad = null
    currentLevel.value = null
    nextLevel.value = null
    required.value = false
    factors.value = []
    loaded.value = false
    loading.value = false
    error.value = null
    enrollment.value = null
    stepUpOpen.value = false
  }

  return {
    currentLevel,
    nextLevel,
    required,
    factors,
    loaded,
    loading,
    error,
    enrollment,
    stepUpOpen,
    step,
    verifiedFactors,
    refresh,
    ensureLoaded,
    startEnrollment,
    confirmEnrollment,
    cancelEnrollment,
    challenge,
    ensureFreshConfirmation,
    confirmStepUp,
    cancelStepUp,
    removeAuthenticator,
    reset,
  }
})
