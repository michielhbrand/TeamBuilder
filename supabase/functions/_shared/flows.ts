import { HttpError, isUuid, mapRpcError, type RpcError } from './http.ts'
import { isMailable, renderInvitation, renderNotification } from './mail.ts'
import type { Inviter, MailTransport, NotificationRow } from './mail.ts'
import { sanitizeSvg, SvgRejected } from './svg.ts'

type RpcResult<T> = PromiseLike<{ data: T | null; error: RpcError | null }>

export interface UserDb {
  createInvitation(organizationId: string, email: string, role: string): RpcResult<string>
  organizationName(organizationId: string): RpcResult<string>
  authorizeLogoChange(organizationId: string): RpcResult<null>
  setOrganizationLogo(organizationId: string, path: string | null): RpcResult<null>
}

export interface AdminDb {
  accountState(email: string): RpcResult<string>
  // Creates the (unconfirmed) account for a new address and returns the one-time token for its sign-up
  // link. Supabase sends nothing: the e-mail is ours.
  createInviteToken(email: string): Promise<{
    tokenHash: string | null
    error: { message?: string; status?: number } | null
  }>
  uploadLogo(path: string, svg: string): Promise<{ error: { message?: string } | null }>
  removeLogo(path: string): Promise<{ error: { message?: string } | null }>
  claimNotifications(limit: number): RpcResult<NotificationRow[]>
  completeNotification(id: number, ok: boolean, error?: string): RpcResult<null>
  queueDeletionReminders(): RpcResult<number>
  dueOrganizations(): RpcResult<Array<{ due_organization_id: string }>>
  storagePaths(
    organizationId: string,
  ): RpcResult<Array<{ storage_bucket: string; storage_path: string }>>
  removeObjects(bucket: string, paths: string[]): Promise<{ error: { message?: string } | null }>
  purge(organizationId: string): RpcResult<null>
  staleAccounts(limit: number): RpcResult<Array<{ stale_user_id: string }>>
  deleteAccount(userId: string): Promise<{ error: { message?: string } | null }>
}

function check<T>(result: { data: T | null; error: RpcError | null }): T | null {
  if (result.error) {
    throw mapRpcError(result.error)
  }

  return result.data
}

// The same answer whether or not the address already has an account, so the endpoint cannot be
// used to find out who is registered.
export const INVITE_RESPONSE = { ok: true, message: 'The invitation was sent.' }

// The sign-up link goes to this site, not to the login service: the app redeems the token only when
// the person presses Continue, so a mail scanner that opens the link cannot use it up.
export function inviteLink(siteUrl: string, tokenHash: string): string {
  const separator = siteUrl.includes('?') ? '&' : '?'

  return `${siteUrl}${separator}token_hash=${encodeURIComponent(tokenHash)}&type=invite`
}

export async function inviteMember(
  input: { organizationId: unknown; email: unknown; role: unknown },
  user: UserDb,
  admin: AdminDb,
  mail: MailTransport,
  siteUrl: string,
  inviter: Inviter,
): Promise<typeof INVITE_RESPONSE> {
  if (!isUuid(input.organizationId)) {
    throw new HttpError(400, 'A valid organization is required.')
  }

  if (typeof input.email !== 'string' || !isMailable(input.email.trim().toLowerCase())) {
    throw new HttpError(400, 'Enter a valid e-mail address.')
  }

  if (input.role !== 'admin' && input.role !== 'member') {
    throw new HttpError(400, 'Choose admin or member.')
  }

  const email = input.email.trim().toLowerCase()

  // Authorization, MFA, step-up, rate limits, duplicate checks, and the audit row all happen here,
  // as the caller, before anything is sent.
  const invitationId = check(await user.createInvitation(input.organizationId, email, input.role))

  if (typeof invitationId !== 'string') {
    throw new HttpError(500, 'The invitation could not be created.')
  }

  const organizationName = check(await user.organizationName(input.organizationId))
  const state = check(await admin.accountState(email))

  let link: string | null = null

  if (state === 'none' || state === 'unconfirmed') {
    const { tokenHash, error } = await admin.createInviteToken(email)

    // 422 means the address became a confirmed account a moment ago: treat it as an existing account.
    if (error && error.status !== 422) {
      console.error('createInviteToken failed', error.status ?? 'unknown')
      throw new HttpError(502, 'The invitation e-mail could not be sent. Try again later.')
    }

    if (!error && !tokenHash) {
      console.error('createInviteToken returned no token')
      throw new HttpError(502, 'The invitation e-mail could not be sent. Try again later.')
    }

    link = tokenHash ? inviteLink(siteUrl, tokenHash) : null
  }

  try {
    await mail.send(
      renderInvitation(
        {
          to: email,
          inviter,
          organizationName: organizationName ?? 'an organization',
          role: input.role,
          link,
        },
        siteUrl,
      ),
    )
  } catch {
    console.error('invitation e-mail could not be sent')
    throw new HttpError(502, 'The invitation e-mail could not be sent. Try again later.')
  }

  return INVITE_RESPONSE
}

export async function changeLogo(
  input: { organizationId: unknown; svg: unknown; remove: unknown },
  user: UserDb,
  admin: AdminDb,
): Promise<{ ok: true; removed: boolean }> {
  if (!isUuid(input.organizationId)) {
    throw new HttpError(400, 'A valid organization is required.')
  }

  const path = `${input.organizationId}/logo.svg`

  // Owner check, step-up, and the rate limit, as the caller, before reading the upload.
  check(await user.authorizeLogoChange(input.organizationId))

  if (input.remove === true) {
    const { error } = await admin.removeLogo(path)

    if (error) {
      throw new HttpError(500, 'The logo could not be removed.')
    }

    check(await user.setOrganizationLogo(input.organizationId, null))
    return { ok: true, removed: true }
  }

  if (typeof input.svg !== 'string') {
    throw new HttpError(400, 'Choose an SVG file.')
  }

  let clean: string

  try {
    clean = sanitizeSvg(input.svg)
  } catch (caught) {
    if (caught instanceof SvgRejected) {
      throw new HttpError(422, caught.message)
    }

    throw caught
  }

  const { error } = await admin.uploadLogo(path, clean)

  if (error) {
    throw new HttpError(500, 'The logo could not be saved.')
  }

  check(await user.setOrganizationLogo(input.organizationId, path))
  return { ok: true, removed: false }
}

export interface MaintenanceReport {
  reminders: number
  mailed: number
  mailFailed: number
  purged: number
  purgeFailed: number
  accountsRemoved: number
  accountsFailed: number
}

export async function runMaintenance(
  admin: AdminDb,
  mail: MailTransport,
  siteUrl: string,
): Promise<MaintenanceReport> {
  const report: MaintenanceReport = {
    reminders: 0,
    mailed: 0,
    mailFailed: 0,
    purged: 0,
    purgeFailed: 0,
    accountsRemoved: 0,
    accountsFailed: 0,
  }

  report.reminders = Number(check(await admin.queueDeletionReminders()) ?? 0)

  const rows = check(await admin.claimNotifications(20)) ?? []

  for (const row of rows) {
    let message: ReturnType<typeof renderNotification> = null

    try {
      message = renderNotification(row, siteUrl)

      if (message) {
        await mail.send(message)
      }

      await admin.completeNotification(row.notification_id, true)
      report.mailed += message ? 1 : 0
    } catch (caught) {
      report.mailFailed += 1
      await admin.completeNotification(
        row.notification_id,
        false,
        caught instanceof Error ? caught.name : 'send failed',
      )
    }
  }

  const due = check(await admin.dueOrganizations()) ?? []

  for (const item of due) {
    const id = item.due_organization_id

    try {
      const paths = check(await admin.storagePaths(id)) ?? []
      const byBucket = new Map<string, string[]>()

      for (const entry of paths) {
        byBucket.set(entry.storage_bucket, [
          ...(byBucket.get(entry.storage_bucket) ?? []),
          entry.storage_path,
        ])
      }

      for (const [bucket, bucketPaths] of byBucket) {
        for (let index = 0; index < bucketPaths.length; index += 100) {
          const { error } = await admin.removeObjects(bucket, bucketPaths.slice(index, index + 100))

          if (error) {
            throw new HttpError(500, 'Stored files could not be removed.')
          }
        }
      }

      check(await admin.purge(id))
      report.purged += 1
    } catch {
      report.purgeFailed += 1
      console.error('purge failed for an organization')
    }
  }

  // Accounts that belong to nobody are removed so the user list does not fill up with people who left or
  // never finished signing up. The database decides which accounts qualify (public.stale_accounts), and
  // removing an account never touches an organization, its data, or its audit log.
  const stale = check(await admin.staleAccounts(20)) ?? []

  for (const item of stale) {
    const { error } = await admin.deleteAccount(item.stale_user_id)

    if (error) {
      report.accountsFailed += 1
      console.error('an unused account could not be removed')
    } else {
      report.accountsRemoved += 1
    }
  }

  return report
}
