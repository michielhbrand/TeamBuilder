import { supabase } from '@/lib/supabase'
import { toOrgError } from '@/lib/org-errors'
import type {
  AuditEntry,
  DeletedOrganization,
  OrganizationInvitation,
  OrganizationMember,
  OrganizationRole,
  PendingInvitation,
  PendingTransfer,
} from '@/types/organization'

interface RpcFailure {
  code?: string | null
  message?: string | null
  hint?: string | null
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)

  if (error) {
    throw toOrgError(error as RpcFailure)
  }

  return data as T
}

async function callFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body })

  if (!error) {
    return data as T
  }

  const context = (error as { context?: Response }).context
  let payload: { error?: string; code?: string } = {}

  if (context && typeof context.json === 'function') {
    payload = (await context.json().catch(() => ({}))) as typeof payload
  }

  throw toOrgError({
    message: payload.error ?? '',
    hint: payload.code ?? null,
    status: context?.status ?? null,
  })
}

type Row = Record<string, unknown>

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const nullableText = (value: unknown): string | null =>
  typeof value === 'string' && value ? value : null

function role(value: unknown): OrganizationRole {
  return value === 'owner' || value === 'admin' ? value : 'member'
}

function invitedRole(value: unknown): 'admin' | 'member' {
  return value === 'admin' ? 'admin' : 'member'
}

export async function fetchCreationAllowance(): Promise<number> {
  return Number(await rpc<number>('my_creation_allowance')) || 0
}

export async function createOrganization(name: string): Promise<string> {
  return rpc<string>('create_organization', { p_name: name })
}

export async function fetchPendingInvitations(): Promise<PendingInvitation[]> {
  const rows = await rpc<Row[] | null>('my_pending_invitations')

  return (rows ?? []).map((row) => ({
    id: text(row.invitation_id),
    organizationId: text(row.organization_id),
    organizationName: text(row.organization_name),
    organizationCreatedAt: text(row.organization_created_at),
    role: invitedRole(row.invitation_role),
    invitedBy: nullableText(row.invited_by_email),
    expiresAt: text(row.expires_at),
  }))
}

export async function acceptInvitation(id: string): Promise<string> {
  return rpc<string>('accept_invitation', { p_invitation_id: id })
}

export async function declineInvitation(id: string): Promise<void> {
  await rpc('decline_invitation', { p_invitation_id: id })
}

export async function fetchMembers(organizationId: string): Promise<OrganizationMember[]> {
  const rows = await rpc<Row[] | null>('list_members', { p_organization_id: organizationId })

  return (rows ?? []).map((row) => ({
    userId: text(row.member_user_id),
    name: text(row.member_name),
    email: nullableText(row.member_email),
    role: role(row.member_role),
    joinedAt: text(row.joined_at),
  }))
}

export async function fetchInvitations(organizationId: string): Promise<OrganizationInvitation[]> {
  const rows = await rpc<Row[] | null>('list_invitations', { p_organization_id: organizationId })

  return (rows ?? []).map((row) => ({
    id: text(row.invitation_id),
    email: text(row.invitation_email),
    role: invitedRole(row.invitation_role),
    invitedBy: nullableText(row.invited_by_email),
    createdAt: text(row.created_at),
    expiresAt: text(row.expires_at),
    expired: row.expired === true,
  }))
}

export async function sendInvitation(
  organizationId: string,
  email: string,
  invitationRole: 'admin' | 'member',
): Promise<void> {
  await callFunction('invite-member', { organizationId, email, role: invitationRole })
}

export async function revokeInvitation(id: string): Promise<void> {
  await rpc('revoke_invitation', { p_invitation_id: id })
}

export async function changeMemberRole(
  organizationId: string,
  userId: string,
  nextRole: 'admin' | 'member',
): Promise<void> {
  await rpc('change_member_role', {
    p_organization_id: organizationId,
    p_user_id: userId,
    p_role: nextRole,
  })
}

export async function removeMember(organizationId: string, userId: string): Promise<void> {
  await rpc('remove_member', { p_organization_id: organizationId, p_user_id: userId })
}

export async function leaveOrganization(organizationId: string): Promise<void> {
  await rpc('leave_organization', { p_organization_id: organizationId })
}

export async function renameOrganization(organizationId: string, name: string): Promise<void> {
  await rpc('rename_organization', { p_organization_id: organizationId, p_name: name })
}

export async function requestOwnershipTransfer(
  organizationId: string,
  toUserId: string,
): Promise<string> {
  return rpc<string>('request_ownership_transfer', {
    p_organization_id: organizationId,
    p_to_user: toUserId,
  })
}

export async function fetchPendingTransfers(): Promise<PendingTransfer[]> {
  const rows = await rpc<Row[] | null>('my_pending_ownership_transfers')

  return (rows ?? []).map((row) => ({
    organizationId: text(row.transfer_organization_id),
    organizationName: text(row.organization_name),
    fromEmail: text(row.from_email),
    expiresAt: text(row.expires_at),
  }))
}

export async function acceptOwnershipTransfer(organizationId: string): Promise<void> {
  await rpc('accept_ownership_transfer', { p_organization_id: organizationId })
}

export async function cancelOwnershipTransfer(organizationId: string): Promise<void> {
  await rpc('cancel_ownership_transfer', { p_organization_id: organizationId })
}

export async function deleteOrganization(
  organizationId: string,
  confirmName: string,
): Promise<string> {
  return rpc<string>('delete_organization', {
    p_organization_id: organizationId,
    p_confirm_name: confirmName,
  })
}

export async function fetchDeletedOrganizations(): Promise<DeletedOrganization[]> {
  const rows = await rpc<Row[] | null>('my_deleted_organizations')

  return (rows ?? []).map((row) => ({
    id: text(row.deleted_organization_id),
    name: text(row.organization_name),
    deletedAt: text(row.deleted_at),
    purgeAfter: text(row.purge_after),
  }))
}

export async function restoreOrganization(organizationId: string): Promise<void> {
  await rpc('restore_organization', { p_organization_id: organizationId })
}

export async function recordExport(organizationId: string, rows: number): Promise<void> {
  await rpc('record_export', { p_organization_id: organizationId, p_row_count: rows })
}

export async function fetchAuditLog(
  organizationId: string,
  before: number | null = null,
): Promise<AuditEntry[]> {
  const rows = await rpc<Row[] | null>('list_audit_log', {
    p_organization_id: organizationId,
    p_limit: 50,
    p_before: before,
  })

  return (rows ?? []).map((row) => ({
    id: Number(row.entry_id) || 0,
    createdAt: text(row.entry_created_at),
    action: text(row.entry_action),
    actorEmail: nullableText(row.entry_actor_email),
    actorRole: text(row.entry_actor_role),
    targetEmail: nullableText(row.entry_target_email),
    detail:
      typeof row.entry_detail === 'object' && row.entry_detail !== null
        ? (row.entry_detail as Record<string, unknown>)
        : {},
  }))
}

export async function changeLogo(organizationId: string, svg: string | null): Promise<void> {
  await callFunction(
    'organization-logo',
    svg === null ? { organizationId, remove: true } : { organizationId, svg, remove: false },
  )
}

// A blob URL, so the top bar logo keeps working after a signed URL would have expired.
export async function fetchLogoUrl(organizationId: string): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from('org-logos')
    .download(`${organizationId}/logo.svg`)

  return error || !data ? null : URL.createObjectURL(new Blob([data], { type: 'image/svg+xml' }))
}
