import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '@/lib/organizations-api'
import { errorMessage } from '@/lib/store-errors'
import type { Organization } from '@/types/organization'

const ACTIVE_ORGANIZATION_KEY = 'teambuilder.activeOrganizationId'

function readStoredOrganization(): string | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    return window.localStorage.getItem(ACTIVE_ORGANIZATION_KEY)
  } catch {
    return null
  }
}

function storeActiveOrganization(id: string | null): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_ORGANIZATION_KEY, id)
    } else {
      window.localStorage.removeItem(ACTIVE_ORGANIZATION_KEY)
    }
  } catch {
    // The in-memory selection still works when storage is unavailable.
  }
}

export const useOrganizationsStore = defineStore('organizations', () => {
  const memberships = ref<Organization[]>([])
  // Organizations this person was added to by signing up from an invitation, shown once.
  const joined = ref<api.JoinedOrganization[]>([])
  const activeOrganizationId = ref<string | null>(readStoredOrganization())
  const loading = ref(false)
  const initialized = ref(false)
  const error = ref<string | null>(null)

  const activeOrganization = computed(
    () => memberships.value.find((item) => item.id === activeOrganizationId.value) ?? null,
  )
  const hasOrganization = computed(() => memberships.value.length > 0)

  function applyMemberships(next: Organization[]): void {
    memberships.value = next
    const stored = activeOrganizationId.value
    const active =
      stored && next.some((item) => item.id === stored) ? stored : (next[0]?.id ?? null)
    activeOrganizationId.value = active
    storeActiveOrganization(active)
  }

  // Signing up from an invitation is the acceptance: before reading memberships, join the person to the
  // organizations that invited this address. It is best effort. If it fails, the person simply has no
  // organization yet, and the Invitations page still works.
  async function claimWaitingInvitations(): Promise<void> {
    try {
      const claimed = await api.claimInvitations()

      if (claimed.length > 0) {
        joined.value = [...joined.value, ...claimed]
      }
    } catch {
      // Nothing to claim, or it could not be done right now.
    }
  }

  async function load(): Promise<void> {
    const firstLoad = memberships.value.length === 0

    await claimWaitingInvitations()
    applyMemberships(await api.fetchMemberships())

    const first = joined.value[0]

    if (firstLoad && first && memberships.value.some((item) => item.id === first.id)) {
      activeOrganizationId.value = first.id
      storeActiveOrganization(first.id)
    }
  }

  async function initialize(): Promise<void> {
    if (initialized.value || loading.value) {
      return
    }

    loading.value = true
    error.value = null

    try {
      await load()
      initialized.value = true
    } catch (caught) {
      error.value = errorMessage(caught)
    } finally {
      loading.value = false
    }
  }

  async function refresh(): Promise<void> {
    if (loading.value) {
      return
    }

    loading.value = true

    try {
      if (memberships.value.length === 0) {
        await load()
      } else {
        applyMemberships(await api.fetchMemberships())
      }

      initialized.value = true
      error.value = null
    } catch (caught) {
      error.value = errorMessage(caught)
    } finally {
      loading.value = false
    }
  }

  function dismissJoined(): void {
    joined.value = []
  }

  function setActiveOrganization(id: string): boolean {
    if (!memberships.value.some((item) => item.id === id)) {
      return false
    }

    activeOrganizationId.value = id
    storeActiveOrganization(id)
    return true
  }

  function reset(): void {
    memberships.value = []
    joined.value = []
    activeOrganizationId.value = null
    loading.value = false
    initialized.value = false
    error.value = null
    storeActiveOrganization(null)
  }

  return {
    memberships,
    joined,
    dismissJoined,
    activeOrganizationId,
    activeOrganization,
    hasOrganization,
    loading,
    initialized,
    error,
    initialize,
    refresh,
    setActiveOrganization,
    reset,
  }
})
