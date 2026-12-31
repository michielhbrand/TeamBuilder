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

export interface JoinedOrganization {
  id: string
  name: string
  role: OrganizationRole
}

// Joins the person to every organization that invited an address they have just signed up with (the
// database only does this for invitations made while the address had no account, once the address
// is confirmed and any required second factor is done). Everything else stays explicit.
export async function claimInvitations(): Promise<JoinedOrganization[]> {
  const { data, error } = await supabase.rpc('claim_my_invitations')

  fail(error)

  return ((data ?? []) as unknown as Array<Record<string, string>>).map((row) => ({
    id: String(row.claimed_organization_id),
    name: String(row.claimed_organization_name),
    role: row.claimed_role as OrganizationRole,
  }))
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
