import { computed } from 'vue'
import { useOrganizationsStore } from '@/stores/organizations'
import type { OrganizationRole } from '@/types/organization'

export const READ_ONLY_REASON = 'Members have read-only access. Ask an admin to make this change.'

export function canWriteRole(role: OrganizationRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin'
}

// Controls are disabled for members so nobody has to find out by failing. This is a convenience:
// the database refuses every write from a member whatever the screen shows.
export function usePermissions() {
  const organizations = useOrganizationsStore()

  const role = computed(() => organizations.activeOrganization?.role ?? null)
  const canWrite = computed(() => canWriteRole(role.value))
  const isOwner = computed(() => role.value === 'owner')
  const readOnlyReason = computed(() => (canWrite.value ? '' : READ_ONLY_REASON))

  return { role, canWrite, isOwner, readOnlyReason }
}
