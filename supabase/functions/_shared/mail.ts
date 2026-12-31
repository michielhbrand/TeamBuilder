export interface MailMessage {
  to: string
  subject: string
  text: string
  html: string
}

export interface MailTransport {
  send(message: MailMessage): Promise<void>
}

export interface NotificationRow {
  notification_id: number
  notification_kind: string
  organization_name: string | null
  actor_email: string | null
  target_email: string | null
  owner_email: string | null
  organization_purge_after: string | null
}

const EMAIL = /^[^@\s<>",;:\\]{1,64}@[^@\s<>",;:\\]{1,190}\.[^@\s<>",;:\\]{2,}$/

export function isMailable(address: string | null | undefined): address is string {
  return typeof address === 'string' && address.length <= 254 && EMAIL.test(address)
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function oneLine(value: string): string {
  return value.replace(/[\r\n\u2028\u2029]+/g, ' ').trim()
}

function formatDate(value: string | null): string {
  const date = value ? new Date(value) : null

  return date && !Number.isNaN(date.getTime()) ? `${date.toISOString().slice(0, 10)} (UTC)` : 'soon'
}

interface Content {
  to: string
  subject: string
  lines: string[]
}

function build(content: Content, siteUrl: string): MailMessage {
  const subject = oneLine(content.subject).slice(0, 200)
  const lines = content.lines.map(oneLine)
  const link = /^https:\/\/[^\s"'<>]+$/.test(siteUrl) ? siteUrl : null
  const text = [
    ...lines,
    ...(link ? ['', `Open TeamBuilder: ${link}`] : []),
    '',
    '— TeamBuilder',
  ].join('\n')
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1c2330">${lines
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join(
      '',
    )}${link ? `<p><a href="${escapeHtml(link)}">Open TeamBuilder</a></p>` : ''}<p style="color:#5b6577">TeamBuilder</p></div>`

  return { to: content.to, subject, text, html }
}

export function renderInvitationNotice(
  input: { to: string; inviterEmail: string; organizationName: string; role: string },
  siteUrl: string,
): MailMessage {
  return build(
    {
      to: input.to,
      subject: `${input.inviterEmail} invited you to ${input.organizationName} on TeamBuilder`,
      lines: [
        `${input.inviterEmail} invited you to join ${input.organizationName} as ${input.role === 'admin' ? 'an admin' : 'a member'}.`,
        'Sign in to TeamBuilder to review and accept the invitation. It expires in 7 days.',
        'This message contains no sign-in link on purpose. If you were not expecting it, ignore it.',
      ],
    },
    siteUrl,
  )
}

export function renderNotification(row: NotificationRow, siteUrl: string): MailMessage | null {
  const organization = row.organization_name ?? 'your organization'
  const actor = row.actor_email ?? 'Someone'

  switch (row.notification_kind) {
    case 'admin_granted': {
      if (!isMailable(row.owner_email) || row.owner_email === row.actor_email) {
        return null
      }

      return build(
        {
          to: row.owner_email,
          subject: `A new admin was added to ${organization}`,
          lines: [
            `${row.target_email ?? 'A person'} is now an admin of ${organization}. Admins can read and change all hiring data and manage members.`,
            `Granted by ${actor}.`,
            'If this is unexpected, open TeamBuilder, remove them from the Members page, and review recent activity.',
          ],
        },
        siteUrl,
      )
    }
    case 'ownership_transfer_requested':
      return isMailable(row.target_email)
        ? build(
            {
              to: row.target_email,
              subject: `${actor} wants to make you the owner of ${organization}`,
              lines: [
                `${actor} asked to transfer ownership of ${organization} to you.`,
                'Sign in to TeamBuilder to accept within 7 days. Nothing changes until you accept.',
              ],
            },
            siteUrl,
          )
        : null
    case 'ownership_transferred':
      return isMailable(row.target_email)
        ? build(
            {
              to: row.target_email,
              subject: `Ownership of ${organization} was transferred`,
              lines: [
                `${actor} is now the owner of ${organization}. You are now an admin.`,
                'If you did not expect this, contact the new owner or your TeamBuilder administrator.',
              ],
            },
            siteUrl,
          )
        : null
    case 'organization_deletion_scheduled':
      return isMailable(row.target_email)
        ? build(
            {
              to: row.target_email,
              subject: `${organization} is scheduled for deletion`,
              lines: [
                `${organization} and all its data will be permanently deleted on ${formatDate(row.organization_purge_after)}.`,
                'Until then the owner can restore it from TeamBuilder. Nobody else can see the data in the meantime.',
              ],
            },
            siteUrl,
          )
        : null
    case 'organization_deletion_reminder':
      return isMailable(row.target_email)
        ? build(
            {
              to: row.target_email,
              subject: `Reminder: ${organization} will be deleted on ${formatDate(row.organization_purge_after)}`,
              lines: [
                `${organization} and all its data will be permanently deleted on ${formatDate(row.organization_purge_after)}.`,
                'Sign in to TeamBuilder and restore it before then if this was a mistake.',
              ],
            },
            siteUrl,
          )
        : null
    default:
      return null
  }
}
