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

export interface OrganizationMember {
  userId: string
  name: string
  email: string | null
  role: OrganizationRole
  joinedAt: string
}

export interface OrganizationInvitation {
  id: string
  email: string
  role: 'admin' | 'member'
  invitedBy: string | null
  createdAt: string
  expiresAt: string
  expired: boolean
}

export interface PendingInvitation {
  id: string
  organizationId: string
  organizationName: string
  organizationCreatedAt: string
  role: 'admin' | 'member'
  invitedBy: string | null
  expiresAt: string
}

export interface PendingTransfer {
  organizationId: string
  organizationName: string
  fromEmail: string
  expiresAt: string
}

export interface DeletedOrganization {
  id: string
  name: string
  deletedAt: string
  purgeAfter: string
}

export interface AuditEntry {
  id: number
  createdAt: string
  action: string
  actorEmail: string | null
  actorRole: string
  targetEmail: string | null
  detail: Record<string, unknown>
}
