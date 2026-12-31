import { getActivePinia } from 'pinia'
import { READ_ONLY_REASON } from '@/lib/use-permissions'
import { useOrganizationsStore } from '@/stores/organizations'

// Every write to hiring data passes through the API modules, and each calls this first. A member is
// refused here with a plain message, before any request leaves the browser. The database refuses the
// same write too, so this is a courtesy, not the protection. An unknown role is let through: the
// database decides.
export function assertCanWrite(organizationId?: string): void {
  if (!getActivePinia()) {
    return
  }

  const organizations = useOrganizationsStore()
  const target = organizationId
    ? organizations.memberships.find((item) => item.id === organizationId)
    : organizations.activeOrganization

  if (target?.role === 'member') {
    throw new Error(READ_ONLY_REASON)
  }
}
