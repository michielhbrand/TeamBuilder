import { supabase } from '@/lib/supabase'
import { fail } from '@/lib/api-shared'
import type {
  Organization,
  OrganizationMembershipRow,
  OrganizationRole,
} from '@/types/organization'

function mapMembership(row: OrganizationMembershipRow): Organization | undefined {
  const organization = Array.isArray(row.organizations) ? row.organizations[0] : row.organizations

  if (!organization) {
    return undefined
  }

  return {
    id: organization.id,
    name: organization.name,
    role: row.role as OrganizationRole,
  }
}

export async function fetchMemberships(): Promise<Organization[]> {
  const { data, error } = await supabase
    .from('organization_members')
    .select('organization_id, role, organizations!inner ( id, name )')

  fail(error)

  return ((data ?? []) as unknown as OrganizationMembershipRow[])
    .map(mapMembership)
    .filter((organization): organization is Organization => Boolean(organization))
    .sort((left, right) => left.name.localeCompare(right.name))
}
