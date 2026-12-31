import { BRAND_MARK_CID } from './brand.ts'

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

export interface Inviter {
  name: string | null
  email: string
}

const EMAIL = /^[^@\s<>",;:\\]{1,64}@[^@\s<>",;:\\]{1,190}\.[^@\s<>",;:\\]{2,}$/

// Links in mail go to the site over https, or to a local dev server. Anything else (javascript:, data:,
// another scheme or host) is never rendered as a link.
const SAFE_URL = /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/)[^\s"'<>]+$/

const COLORS = {
  canvas: '#f5f7fa',
  card: '#ffffff',
  line: '#d9e1ea',
  ink: '#0a1b2e',
  body: '#1c2330',
  muted: '#58687a',
  accent: '#1d4ed8',
  accentInk: '#ffffff',
}
const FONT = 'Arial,Helvetica,sans-serif'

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

function stripControl(value: string): string {
  return [...value]
    .map((char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? ' ' : char))
    .join('')
}

// People choose their own display name, so it is cleaned and shortened before it goes anywhere near a
// subject or a body.
function cleanName(value: string | null | undefined): string {
  return stripControl(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim()
}

// The name is only ever shown together with the address that was verified at sign-in, so a chosen
// name cannot pass for somebody else.
export function inviterLabel(inviter: Inviter): string {
  const name = cleanName(inviter.name)

  return name && name.toLowerCase() !== inviter.email.toLowerCase()
    ? `${name} (${inviter.email})`
    : inviter.email
}

function formatDate(value: string | null): string {
  const date = value ? new Date(value) : null

  return date && !Number.isNaN(date.getTime()) ? `${date.toISOString().slice(0, 10)} (UTC)` : 'soon'
}

interface Content {
  to: string
  subject: string
  heading?: string
  lines: string[]
  // undefined: a button to the site. null: no button. Otherwise the given button.
  button?: { label: string; url: string } | null
  notes?: string[]
}

function renderHtml(
  heading: string,
  lines: string[],
  button: { label: string; url: string } | null,
  notes: string[],
): string {
  const paragraph = (value: string, style: string) =>
    `<p style="margin:0 0 12px 0;${style}">${escapeHtml(value)}</p>`
  const body = lines.map((line) => paragraph(line, '')).join('')
  const cta = button
    ? `<tr><td style="padding:4px 28px 8px 28px"><a href="${escapeHtml(button.url)}" style="display:inline-block;background:${COLORS.accent};color:${COLORS.accentInk};text-decoration:none;font-family:${FONT};font-size:15px;font-weight:bold;padding:12px 22px;border-radius:8px">${escapeHtml(button.label)}</a></td></tr>`
    : ''
  const fallback = button
    ? paragraph(
        'If the button does not work, copy this address into your browser:',
        `font-size:13px;color:${COLORS.muted};margin-bottom:4px`,
      ) +
      `<p style="margin:0 0 12px 0;font-size:13px;color:${COLORS.muted};word-break:break-all">${escapeHtml(button.url)}</p>`
    : ''
  const footer = notes
    .map((note) => paragraph(note, `font-size:13px;color:${COLORS.muted}`))
    .join('')

  return (
    `<!doctype html><html lang="en"><body style="margin:0;padding:0;background:${COLORS.canvas}">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.canvas}"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:${COLORS.card};border:1px solid ${COLORS.line};border-radius:12px;font-family:${FONT};color:${COLORS.body};font-size:15px;line-height:1.55">` +
    `<tr><td style="padding:24px 28px 8px 28px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>` +
    `<td><img src="cid:${BRAND_MARK_CID}" width="36" height="36" alt="TeamBuilder" style="display:block;border:0;border-radius:8px"></td>` +
    `<td style="padding-left:10px;font-family:${FONT};font-size:18px;font-weight:bold;color:${COLORS.ink}">TeamBuilder</td>` +
    `</tr></table></td></tr>` +
    `<tr><td style="padding:12px 28px 4px 28px;font-family:${FONT};font-size:20px;font-weight:bold;line-height:1.3;color:${COLORS.ink}">${escapeHtml(heading)}</td></tr>` +
    `<tr><td style="padding:8px 28px 4px 28px">${body}</td></tr>` +
    cta +
    `<tr><td style="padding:12px 28px 24px 28px">${fallback}${footer}</td></tr>` +
    `</table></td></tr></table></body></html>`
  )
}

function build(content: Content, siteUrl: string): MailMessage {
  const subject = oneLine(content.subject).slice(0, 200)
  const heading = oneLine(content.heading ?? content.subject).slice(0, 200)
  const lines = content.lines.map(oneLine)
  const notes = (content.notes ?? []).map(oneLine)
  const requested =
    content.button === undefined ? { label: 'Open TeamBuilder', url: siteUrl } : content.button
  const button = requested && SAFE_URL.test(requested.url) ? requested : null
  const text = [
    heading,
    '',
    ...lines,
    ...(button ? ['', `${oneLine(button.label)}: ${button.url}`] : []),
    ...(notes.length ? ['', ...notes] : []),
    '',
    '— TeamBuilder',
  ].join('\n')

  return { to: content.to, subject, text, html: renderHtml(heading, lines, button, notes) }
}

// `link` is the personal sign-up link for someone with no account yet. Without it the person already
// has an account, so the e-mail points at the site: signing in is what adds them.
export function renderInvitation(
  input: {
    to: string
    inviter: Inviter
    organizationName: string
    role: string
    link: string | null
  },
  siteUrl: string,
): MailMessage {
  const who = inviterLabel(input.inviter)
  const role = input.role === 'admin' ? 'an admin' : 'a member'
  const organization = stripControl(input.organizationName).replace(/\s+/g, ' ').trim()
  const subject = `${cleanName(input.inviter.name) || input.inviter.email} invited you to ${organization} on TeamBuilder`

  if (input.link) {
    return build(
      {
        to: input.to,
        subject,
        heading: `Join ${organization} on TeamBuilder`,
        lines: [
          `${who} invited you to join ${organization} on TeamBuilder as ${role}.`,
          'TeamBuilder is where this team manages its hiring. Choose a password to finish setting up your account, and you join as soon as you are done.',
        ],
        button: { label: 'Set up my account', url: input.link },
        notes: [
          'The link is personal, so please do not forward it. If it has expired, ask the person who invited you to send it again.',
          'If you were not expecting this, ignore this e-mail. Nothing happens unless you follow the link.',
        ],
      },
      siteUrl,
    )
  }

  return build(
    {
      to: input.to,
      subject,
      heading: `Join ${organization} on TeamBuilder`,
      lines: [
        `${who} invited you to join ${organization} on TeamBuilder as ${role}.`,
        'You already have a TeamBuilder account. Sign in with this e-mail address and you are added to the organization straight away.',
      ],
      notes: [
        'The invitation expires after 7 days. If you were not expecting it, ignore this e-mail and nothing happens.',
      ],
    },
    siteUrl,
  )
}

export function renderNotification(row: NotificationRow, siteUrl: string): MailMessage | null {
  const organization = row.organization_name ?? 'your organization'
  const actor = row.actor_email ?? 'Someone'

  switch (row.notification_kind) {
    case 'ownership_transfer_requested':
      return isMailable(row.target_email)
        ? build(
            {
              to: row.target_email,
              subject: `${actor} wants to make you the owner of ${organization} on TeamBuilder`,
              heading: `Ownership of ${organization}`,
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
              subject: `Ownership of ${organization} was transferred on TeamBuilder`,
              heading: `Ownership of ${organization}`,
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
              subject: `${organization} is scheduled for deletion on TeamBuilder`,
              heading: `${organization} is scheduled for deletion`,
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
              heading: `${organization} will be deleted`,
              lines: [
                `${organization} and all its data will be permanently deleted on ${formatDate(row.organization_purge_after)}.`,
                'Sign in to TeamBuilder and restore it before then if this was a mistake.',
              ],
            },
            siteUrl,
          )
        : null
    default:
      // Includes the retired admin_granted kind: role changes take effect at once and send no e-mail.
      return null
  }
}
