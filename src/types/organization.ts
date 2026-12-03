export type OrganizationRole = 'owner' | 'admin' | 'member'

export interface Organization {
  id: string
  name: string
  role: OrganizationRole
}

export interface OrganizationMembershipRow {
  organization_id: string
  role: string
  organizations: { id: string; name: string } | { id: string; name: string }[] | null
}
