import { ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '@/lib/history-api'
import { errorMessage } from '@/lib/store-errors'
import { useOrganizationsStore } from '@/stores/organizations'
import type { HireRecord, HiringMonth } from '@/types/history'

export const useHistoryStore = defineStore('history', () => {
  const organizations = useOrganizationsStore()
  const months = ref<HiringMonth[]>([])
  const hires = ref<HireRecord[]>([])
  const loading = ref(false)
  const refreshing = ref(false)
  const initialized = ref(false)
  const error = ref<string | null>(null)

  async function initialize(): Promise<void> {
    const organizationId = organizations.activeOrganizationId

    if (!organizationId || initialized.value || loading.value) {
      return
    }

    loading.value = true
    error.value = null

    try {
      const [nextMonths, nextHires] = await Promise.all([
        api.fetchHiringMonthly(organizationId),
        api.fetchHireHistory(organizationId),
      ])

      // Drop an answer that arrives after the organization changed.
      if (organizations.activeOrganizationId === organizationId) {
        months.value = nextMonths
        hires.value = nextHires
        initialized.value = true
      }
    } catch (caught) {
      if (organizations.activeOrganizationId === organizationId) {
        error.value = errorMessage(caught)
      }
    } finally {
      if (organizations.activeOrganizationId === organizationId) {
        loading.value = false
      }
    }
  }

  async function refresh(): Promise<void> {
    const organizationId = organizations.activeOrganizationId

    if (!organizationId || !initialized.value || refreshing.value) {
      return
    }

    refreshing.value = true

    try {
      const [nextMonths, nextHires] = await Promise.all([
        api.fetchHiringMonthly(organizationId),
        api.fetchHireHistory(organizationId),
      ])

      if (organizations.activeOrganizationId === organizationId) {
        months.value = nextMonths
        hires.value = nextHires
        error.value = null
      }
    } catch (caught) {
      if (organizations.activeOrganizationId === organizationId) {
        error.value = errorMessage(caught)
      }
    } finally {
      if (organizations.activeOrganizationId === organizationId) {
        refreshing.value = false
      }
    }
  }

  function reset(): void {
    months.value = []
    hires.value = []
    loading.value = false
    refreshing.value = false
    initialized.value = false
    error.value = null
  }

  return { months, hires, loading, initialized, error, initialize, refresh, reset }
})
