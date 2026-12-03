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

  async function initialize(): Promise<void> {
    if (initialized.value || loading.value) {
      return
    }

    loading.value = true
    error.value = null

    try {
      applyMemberships(await api.fetchMemberships())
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
      applyMemberships(await api.fetchMemberships())
      initialized.value = true
      error.value = null
    } catch (caught) {
      error.value = errorMessage(caught)
    } finally {
      loading.value = false
    }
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
    activeOrganizationId.value = null
    loading.value = false
    initialized.value = false
    error.value = null
    storeActiveOrganization(null)
  }

  return {
    memberships,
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
