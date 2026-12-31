import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { BRAND_MARK_CID, BRAND_MARK_PNG_BASE64 } from './brand.ts'
import type { AdminDb, UserDb } from './flows.ts'
import { HttpError, bearerOnly, parseAllowedOrigins } from './http.ts'
import type { MailMessage, MailTransport } from './mail.ts'

export const DEFAULT_ORIGINS = [
  'https://michielhbrand.github.io',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
]

export function allowedOrigins(): Set<string> {
  return parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS'), DEFAULT_ORIGINS)
}

export function requiredEnv(name: string): string {
  const value = Deno.env.get(name)?.trim()

  if (!value) {
    throw new HttpError(503, 'This feature is not configured.')
  }

  return value
}

export function siteUrl(): string {
  const value = requiredEnv('SITE_URL')

  if (!/^https?:\/\/[^\s]+$/.test(value)) {
    throw new HttpError(503, 'This feature is not configured.')
  }

  return value
}

export function adminClient(): SupabaseClient {
  return createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export async function authenticate(request: Request): Promise<{
  client: SupabaseClient
  userId: string
  email: string
  name: string | null
}> {
  const authorization = bearerOnly(request.headers.get('Authorization'))

  if (!authorization) {
    throw new HttpError(401, 'Sign in to continue.')
  }

  const client = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  })
  const { data, error } = await client.auth.getUser()
  const email = data.user?.email?.trim().toLowerCase()

  if (error || !data.user || !email) {
    throw new HttpError(401, 'Sign in to continue.')
  }

  const fullName = data.user.user_metadata?.full_name

  return {
    client,
    userId: data.user.id,
    email,
    name: typeof fullName === 'string' ? fullName : null,
  }
}

export function userDb(client: SupabaseClient): UserDb {
  return {
    createInvitation: (organizationId, email, role) =>
      client.rpc('create_invitation', {
        p_organization_id: organizationId,
        p_email: email,
        p_role: role,
      }),
    organizationName: async (organizationId) => {
      const { data, error } = await client
        .from('organizations')
        .select('name')
        .eq('id', organizationId)
        .maybeSingle()

      return { data: (data?.name as string | undefined) ?? null, error }
    },
    authorizeLogoChange: (organizationId) =>
      client.rpc('authorize_logo_change', { p_organization_id: organizationId }),
    setOrganizationLogo: (organizationId, path) =>
      client.rpc('set_organization_logo', { p_organization_id: organizationId, p_path: path }),
  }
}

export function adminDb(admin: SupabaseClient): AdminDb {
  return {
    accountState: (email) => admin.rpc('account_state', { p_email: email }),
    createInviteToken: async (email) => {
      const { data, error } = await admin.auth.admin.generateLink({
        type: 'invite',
        email,
        options: { redirectTo: siteUrl() },
      })

      return { tokenHash: data?.properties?.hashed_token ?? null, error }
    },
    uploadLogo: async (path, svg) => {
      const { error } = await admin.storage
        .from('org-logos')
        .upload(path, new Blob([svg], { type: 'image/svg+xml' }), {
          contentType: 'image/svg+xml',
          upsert: true,
          cacheControl: '60',
        })

      return { error }
    },
    removeLogo: async (path) => {
      const { error } = await admin.storage.from('org-logos').remove([path])

      return { error }
    },
    claimNotifications: (limit) => admin.rpc('claim_notifications', { p_limit: limit }),
    completeNotification: (id, ok, message) =>
      admin.rpc('complete_notification', { p_id: id, p_ok: ok, p_error: message ?? null }),
    queueDeletionReminders: () => admin.rpc('queue_deletion_reminders'),
    dueOrganizations: () => admin.rpc('organizations_due_for_purge'),
    storagePaths: (organizationId) =>
      admin.rpc('organization_storage_paths', { p_organization_id: organizationId }),
    removeObjects: async (bucket, paths) => {
      const { error } = await admin.storage.from(bucket).remove(paths)

      return { error }
    },
    purge: (organizationId) =>
      admin.rpc('purge_organization', { p_organization_id: organizationId }),
    staleAccounts: (limit) => admin.rpc('stale_accounts', { p_limit: limit }),
    deleteAccount: async (userId) => {
      const { error } = await admin.auth.admin.deleteUser(userId)

      return { error }
    },
  }
}

// SMTP: the one place that knows about the mail provider. Swapping Gmail for a transactional
// provider later means changing the secrets, or this function.
export async function smtpTransport(): Promise<MailTransport> {
  const { default: nodemailer } = await import('npm:nodemailer@6')
  const port = Number(requiredEnv('SMTP_PORT'))
  const transporter = nodemailer.createTransport({
    host: requiredEnv('SMTP_HOST'),
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: requiredEnv('SMTP_USER'), pass: requiredEnv('SMTP_PASSWORD') },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })
  const from = requiredEnv('SMTP_FROM')

  return {
    async send(message: MailMessage): Promise<void> {
      await transporter.sendMail({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        // The logo travels inside the message, so it shows without "load images" and without a
        // request to any server.
        attachments: [
          {
            filename: 'teambuilder.png',
            content: BRAND_MARK_PNG_BASE64,
            encoding: 'base64',
            contentType: 'image/png',
            cid: BRAND_MARK_CID,
            contentDisposition: 'inline',
          },
        ],
      })
    },
  }
}
