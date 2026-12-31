import { describe, expect, it, vi } from 'vitest'
import {
  INVITE_RESPONSE,
  changeLogo,
  inviteLink,
  inviteMember,
  runMaintenance,
  type AdminDb,
  type UserDb,
} from '../../supabase/functions/_shared/flows'
import { HttpError } from '../../supabase/functions/_shared/http'
import type { MailMessage, MailTransport } from '../../supabase/functions/_shared/mail'

function stub<T extends (...args: never[]) => unknown>(implementation: T) {
  return vi.fn<T>(implementation)
}

const ORG = '2b000000-0000-4000-8000-000000000001'
const ok = <T>(data: T) => Promise.resolve({ data, error: null })
const fail = (code: string, message = 'x', hint: string | null = null) =>
  Promise.resolve({ data: null, error: { code, message, hint } })

function userDb(overrides: Partial<UserDb> = {}): UserDb {
  return {
    createInvitation: stub(() => ok('inv-1')),
    organizationName: stub(() => ok('Acme')),
    authorizeLogoChange: stub(() => ok(null)),
    setOrganizationLogo: stub(() => ok(null)),
    ...overrides,
  }
}

function adminDb(overrides: Partial<AdminDb> = {}): AdminDb {
  return {
    accountState: stub(() => ok('none')),
    createInviteToken: stub(() => Promise.resolve({ tokenHash: 'hash-123', error: null })),
    uploadLogo: stub(() => Promise.resolve({ error: null })),
    removeLogo: stub(() => Promise.resolve({ error: null })),
    claimNotifications: stub(() => ok([])),
    completeNotification: stub(() => ok(null)),
    queueDeletionReminders: stub(() => ok(0)),
    dueOrganizations: stub(() => ok([])),
    storagePaths: stub(() => ok([])),
    removeObjects: stub(() => Promise.resolve({ error: null })),
    purge: stub(() => ok(null)),
    staleAccounts: stub(() => ok([])),
    deleteAccount: stub(() => Promise.resolve({ error: null })),
    ...overrides,
  }
}

function mailer(): MailTransport & { sent: MailMessage[] } {
  const sent: MailMessage[] = []

  return {
    sent,
    send: stub((message: MailMessage) => {
      sent.push(message)
      return Promise.resolve()
    }),
  }
}

const SITE = 'https://example.github.io/TeamBuilder/'

describe('inviteMember', () => {
  const input = { organizationId: ORG, email: ' New@Example.com ', role: 'member' }
  const boss = { name: 'Bo Boss', email: 'boss@example.com' }

  it('sends one branded invitation for a new address, with a personal sign-up link and no Supabase mail', async () => {
    const user = userDb()
    const admin = adminDb()
    const mail = mailer()

    await expect(inviteMember(input, user, admin, mail, SITE, boss)).resolves.toEqual(
      INVITE_RESPONSE,
    )

    expect(user.createInvitation).toHaveBeenCalledWith(ORG, 'new@example.com', 'member')
    expect(admin.createInviteToken).toHaveBeenCalledWith('new@example.com')
    expect(mail.sent).toHaveLength(1)

    const [message] = mail.sent
    expect(message?.to).toBe('new@example.com')
    expect(message?.subject).toBe('Bo Boss invited you to Acme on TeamBuilder')
    expect(message?.text).toContain(
      'Bo Boss (boss@example.com) invited you to join Acme on TeamBuilder',
    )
    expect(message?.html).toContain('Bo Boss (boss@example.com)')
    expect(message?.html).toContain('Acme')
    expect(message?.html).toContain('TeamBuilder')
    expect(message?.html).toContain('src="cid:teambuilder-logo"')
    expect(message?.text).toContain(`${SITE}?token_hash=hash-123&type=invite`)
    expect(message?.html).toContain(
      `${SITE}?token_hash=hash-123${String.fromCharCode(38)}amp;type=invite`,
    )
  })

  it('names the platform, the organization and the person in the subject and the body', async () => {
    const mail = mailer()

    await inviteMember(input, userDb(), adminDb(), mail, SITE, boss)

    const message = mail.sent[0]!
    for (const part of ['TeamBuilder', 'Acme', 'Bo Boss', 'boss@example.com']) {
      expect(`${message.subject}\n${message.text}`).toContain(part)
    }
  })

  it('falls back to the address when the inviter has no name', async () => {
    const mail = mailer()

    await inviteMember(input, userDb(), adminDb(), mail, SITE, {
      name: null,
      email: 'boss@example.com',
    })

    expect(mail.sent[0]?.subject).toBe('boss@example.com invited you to Acme on TeamBuilder')
    expect(mail.sent[0]?.text).toContain('boss@example.com invited you to join Acme')
  })

  it('points an existing account at the site, with no sign-up token, and says signing in adds them', async () => {
    const admin = adminDb({ accountState: stub(() => ok('confirmed')) })
    const mail = mailer()

    await expect(inviteMember(input, userDb(), admin, mail, SITE, boss)).resolves.toEqual(
      INVITE_RESPONSE,
    )

    expect(admin.createInviteToken).not.toHaveBeenCalled()
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]?.to).toBe('new@example.com')
    expect(mail.sent[0]?.text).toContain('Bo Boss (boss@example.com) invited you to join Acme')
    expect(mail.sent[0]?.text).toContain('you are added to the organization straight away')
    expect(mail.sent[0]?.text).not.toMatch(/token_hash|type=invite/i)
    expect(mail.sent[0]?.html.match(/href="([^"]*)"/g)).toEqual([`href="${SITE}"`])
  })

  it('gives the same answer for new, unconfirmed, and existing accounts', async () => {
    const answers = []

    for (const state of ['none', 'unconfirmed', 'confirmed']) {
      answers.push(
        await inviteMember(
          input,
          userDb(),
          adminDb({ accountState: stub(() => ok(state)) }),
          mailer(),
          SITE,
          boss,
        ),
      )
    }

    expect(new Set(answers.map((item) => JSON.stringify(item))).size).toBe(1)
  })

  it('re-invites an unconfirmed account with a fresh link', async () => {
    const admin = adminDb({ accountState: stub(() => ok('unconfirmed')) })
    const mail = mailer()

    await inviteMember(input, userDb(), admin, mail, SITE, boss)

    expect(admin.createInviteToken).toHaveBeenCalledOnce()
    expect(mail.sent[0]?.text).toContain('token_hash=hash-123')
  })

  it('never touches the login service or mail when the database refuses the invitation', async () => {
    const admin = adminDb()
    const mail = mailer()

    for (const [code, status] of [
      ['42501', 403],
      ['P0001', 400],
      ['PT429', 429],
      ['23505', 409],
      ['22023', 400],
    ] as const) {
      const user = userDb({ createInvitation: stub(() => fail(code, 'denied')) })

      await expect(inviteMember(input, user, admin, mail, SITE, boss)).rejects.toMatchObject({
        status,
      })
    }

    expect(admin.accountState).not.toHaveBeenCalled()
    expect(admin.createInviteToken).not.toHaveBeenCalled()
    expect(mail.sent).toHaveLength(0)
  })

  it('asks for step-up with a machine-readable hint', async () => {
    const user = userDb({ createInvitation: stub(() => fail('42501', 'x', 'step_up_required')) })

    await expect(inviteMember(input, user, adminDb(), mailer(), SITE, boss)).rejects.toMatchObject({
      status: 403,
      code: 'step_up_required',
    })
  })

  it.each([
    ['a missing organization', { ...input, organizationId: undefined }],
    ['a malformed organization', { ...input, organizationId: 'not-a-uuid' }],
    ['a malformed e-mail address', { ...input, email: 'nope' }],
    ['an e-mail address with a comma', { ...input, email: 'a@b.com,c@d.com' }],
    ['an e-mail address with angle brackets', { ...input, email: '<a@b.com>' }],
    ['a non-string e-mail address', { ...input, email: 7 }],
    ['the owner role', { ...input, role: 'owner' }],
    ['no role', { ...input, role: undefined }],
  ])('rejects %s before calling anything', async (_label, bad) => {
    const user = userDb()
    const admin = adminDb()

    await expect(inviteMember(bad, user, admin, mailer(), SITE, boss)).rejects.toThrow(HttpError)
    expect(user.createInvitation).not.toHaveBeenCalled()
    expect(admin.accountState).not.toHaveBeenCalled()
  })

  it('reports a link failure without leaking provider details, and sends nothing', async () => {
    const admin = adminDb({
      createInviteToken: stub(() =>
        Promise.resolve({
          tokenHash: null,
          error: { message: 'smtp password wrong', status: 500 },
        }),
      ),
    })
    const mail = mailer()

    await expect(inviteMember(input, userDb(), admin, mail, SITE, boss)).rejects.toMatchObject({
      status: 502,
      message: expect.not.stringContaining('password'),
    })
    expect(mail.sent).toHaveLength(0)
  })

  it('refuses to send an invitation with no usable link', async () => {
    const admin = adminDb({
      createInviteToken: stub(() => Promise.resolve({ tokenHash: null, error: null })),
    })
    const mail = mailer()

    await expect(inviteMember(input, userDb(), admin, mail, SITE, boss)).rejects.toMatchObject({
      status: 502,
    })
    expect(mail.sent).toHaveLength(0)
  })

  it('treats "already registered" as an existing account and still tells the person', async () => {
    const admin = adminDb({
      createInviteToken: stub(() => Promise.resolve({ tokenHash: null, error: { status: 422 } })),
    })
    const mail = mailer()

    await expect(inviteMember(input, userDb(), admin, mail, SITE, boss)).resolves.toEqual(
      INVITE_RESPONSE,
    )
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]?.text).not.toMatch(/token_hash/)
  })

  it('reports a mail delivery failure without leaking provider details', async () => {
    const mail: MailTransport = {
      send: stub(() => Promise.reject(new Error('535 bad credentials for app.teambuilder'))),
    }

    await expect(inviteMember(input, userDb(), adminDb(), mail, SITE, boss)).rejects.toMatchObject({
      status: 502,
      message: expect.not.stringContaining('credentials'),
    })
  })

  it('builds the link on the site address and escapes the token', () => {
    expect(inviteLink('https://x.example/app/', 'a b&c')).toBe(
      'https://x.example/app/?token_hash=a%20b%26c&type=invite',
    )
    expect(inviteLink('https://x.example/app/?v=1', 'abc')).toBe(
      'https://x.example/app/?v=1&token_hash=abc&type=invite',
    )
  })
})

describe('changeLogo', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="#123456"/></svg>'

  it('authorizes first, sanitizes, uploads, then records the path', async () => {
    const order: string[] = []
    const user = userDb({
      authorizeLogoChange: stub(() => {
        order.push('authorize')
        return ok(null)
      }),
      setOrganizationLogo: stub(() => {
        order.push('record')
        return ok(null)
      }),
    })
    const admin = adminDb({
      uploadLogo: stub(() => {
        order.push('upload')
        return Promise.resolve({ error: null })
      }),
    })

    await expect(
      changeLogo({ organizationId: ORG, svg, remove: false }, user, admin),
    ).resolves.toEqual({ ok: true, removed: false })

    expect(order).toEqual(['authorize', 'upload', 'record'])
    expect(admin.uploadLogo).toHaveBeenCalledWith(`${ORG}/logo.svg`, svg)
  })

  it('uploads the sanitized text, never the original', async () => {
    const admin = adminDb()

    await changeLogo(
      { organizationId: ORG, svg: `<!-- hi -->\n${svg}\n`, remove: false },
      userDb(),
      admin,
    )

    expect(admin.uploadLogo).toHaveBeenCalledWith(`${ORG}/logo.svg`, svg)
  })

  it('rejects a hostile file and writes nothing', async () => {
    const user = userDb()
    const admin = adminDb()

    await expect(
      changeLogo(
        {
          organizationId: ORG,
          svg: '<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>',
          remove: false,
        },
        user,
        admin,
      ),
    ).rejects.toMatchObject({ status: 422 })

    expect(admin.uploadLogo).not.toHaveBeenCalled()
    expect(user.setOrganizationLogo).not.toHaveBeenCalled()
  })

  it('does not read or store anything when the caller is not the owner', async () => {
    const user = userDb({
      authorizeLogoChange: stub(() => fail('42501', 'Only the owner can do this')),
    })
    const admin = adminDb()

    await expect(
      changeLogo({ organizationId: ORG, svg, remove: false }, user, admin),
    ).rejects.toMatchObject({
      status: 403,
      message: 'Only the owner can do this',
    })
    expect(admin.uploadLogo).not.toHaveBeenCalled()
    expect(admin.removeLogo).not.toHaveBeenCalled()
  })

  it('does not reveal other organizations to outsiders', async () => {
    const user = userDb({
      authorizeLogoChange: stub(() => fail('P0001', 'Organization not found')),
    })

    await expect(
      changeLogo({ organizationId: ORG, svg, remove: false }, user, adminDb()),
    ).rejects.toMatchObject({ status: 404 })
  })

  it('removes the logo', async () => {
    const user = userDb()
    const admin = adminDb()

    await expect(
      changeLogo({ organizationId: ORG, svg: undefined, remove: true }, user, admin),
    ).resolves.toEqual({ ok: true, removed: true })
    expect(admin.removeLogo).toHaveBeenCalledWith(`${ORG}/logo.svg`)
    expect(user.setOrganizationLogo).toHaveBeenCalledWith(ORG, null)
  })

  it('only ever writes inside the organization folder', async () => {
    const admin = adminDb()

    await changeLogo({ organizationId: ORG, svg, remove: false }, userDb(), admin)

    for (const call of vi.mocked(admin.uploadLogo).mock.calls) {
      expect(call[0]).toBe(`${ORG}/logo.svg`)
    }
  })

  it.each([
    ['a missing organization', { organizationId: undefined, svg, remove: false }],
    ['a path-like organization', { organizationId: '../x', svg, remove: false }],
    ['a missing file', { organizationId: ORG, svg: undefined, remove: false }],
    ['a non-string file', { organizationId: ORG, svg: { a: 1 }, remove: false }],
  ])('rejects %s', async (_label, bad) => {
    const admin = adminDb()

    await expect(changeLogo(bad, userDb(), admin)).rejects.toThrow(HttpError)
    expect(admin.uploadLogo).not.toHaveBeenCalled()
  })

  it('reports a storage failure without recording a path', async () => {
    const user = userDb()
    const admin = adminDb({
      uploadLogo: stub(() => Promise.resolve({ error: { message: 'disk' } })),
    })

    await expect(
      changeLogo({ organizationId: ORG, svg, remove: false }, user, admin),
    ).rejects.toMatchObject({
      status: 500,
    })
    expect(user.setOrganizationLogo).not.toHaveBeenCalled()
  })
})

describe('runMaintenance', () => {
  const row = (kind: string, extra: Record<string, unknown> = {}) => ({
    notification_id: 1,
    notification_kind: kind,
    organization_name: 'Acme',
    actor_email: 'actor@example.com',
    target_email: 'target@example.com',
    owner_email: 'owner@example.com',
    organization_purge_after: '2027-01-08T10:00:00Z',
    ...extra,
  })

  it('sends no e-mail for a role change, even if an old admin notice is still queued', async () => {
    const admin = adminDb({ claimNotifications: stub(() => ok([row('admin_granted')])) })
    const mail = mailer()

    const report = await runMaintenance(admin, mail, SITE)

    expect(mail.sent).toHaveLength(0)
    expect(report.mailed).toBe(0)
    expect(admin.completeNotification).toHaveBeenCalledWith(1, true)
  })

  it('mails an ownership request to the person asked', async () => {
    const admin = adminDb({
      claimNotifications: stub(() => ok([row('ownership_transfer_requested')])),
    })
    const mail = mailer()

    const report = await runMaintenance(admin, mail, SITE)

    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]?.to).toBe('target@example.com')
    expect(mail.sent[0]?.subject).toContain('owner of Acme on TeamBuilder')
    expect(mail.sent[0]?.html).toContain('src="cid:teambuilder-logo"')
    expect(report.mailed).toBe(1)
  })

  it('sends deletion notices and reminders with the purge date', async () => {
    const admin = adminDb({
      claimNotifications: stub(() =>
        ok([
          row('organization_deletion_scheduled'),
          row('organization_deletion_reminder', { notification_id: 2 }),
        ]),
      ),
    })
    const mail = mailer()

    await runMaintenance(admin, mail, SITE)

    expect(mail.sent.map((item) => item.to)).toEqual(['target@example.com', 'target@example.com'])
    expect(mail.sent[1]?.subject).toContain('2027-01-08')
  })

  it('marks a failed send so it can be retried, and carries on', async () => {
    const mail: MailTransport = {
      send: vi
        .fn<MailTransport['send']>()
        .mockRejectedValueOnce(new Error('smtp down'))
        .mockResolvedValue(undefined),
    }
    const admin = adminDb({
      claimNotifications: stub(() =>
        ok([row('ownership_transferred'), row('ownership_transferred', { notification_id: 2 })]),
      ),
    })

    const report = await runMaintenance(admin, mail, SITE)

    expect(report.mailFailed).toBe(1)
    expect(report.mailed).toBe(1)
    expect(admin.completeNotification).toHaveBeenCalledWith(1, false, 'Error')
    expect(admin.completeNotification).toHaveBeenCalledWith(2, true)
  })

  it('completes unknown kinds without mailing anything', async () => {
    const admin = adminDb({ claimNotifications: stub(() => ok([row('something_new')])) })
    const mail = mailer()

    await runMaintenance(admin, mail, SITE)

    expect(mail.sent).toHaveLength(0)
    expect(admin.completeNotification).toHaveBeenCalledWith(1, true)
  })

  it('refuses to mail an address that could inject headers', async () => {
    const admin = adminDb({
      claimNotifications: stub(() =>
        ok([row('ownership_transferred', { target_email: 'a@b.com\nBcc: x@y.com' })]),
      ),
    })
    const mail = mailer()

    await runMaintenance(admin, mail, SITE)

    expect(mail.sent).toHaveLength(0)
  })

  it('removes stored files before purging, and purges nothing when removal fails', async () => {
    const order: string[] = []
    const base = {
      dueOrganizations: stub(() => ok([{ due_organization_id: ORG }])),
      storagePaths: stub(() =>
        ok([
          { storage_bucket: 'cvs', storage_path: 'a/cv.pdf' },
          { storage_bucket: 'job-specs', storage_path: 'b/job-spec.pdf' },
          { storage_bucket: 'org-logos', storage_path: `${ORG}/logo.svg` },
        ]),
      ),
    }

    const good = adminDb({
      ...base,
      removeObjects: stub((bucket: string) => {
        order.push(`remove:${bucket}`)
        return Promise.resolve({ error: null })
      }),
      purge: stub(() => {
        order.push('purge')
        return ok(null)
      }),
    })

    expect((await runMaintenance(good, mailer(), SITE)).purged).toBe(1)
    expect(order).toEqual(['remove:cvs', 'remove:job-specs', 'remove:org-logos', 'purge'])

    const bad = adminDb({
      ...base,
      removeObjects: stub(() => Promise.resolve({ error: { message: 'down' } })),
    })
    const report = await runMaintenance(bad, mailer(), SITE)

    expect(bad.purge).not.toHaveBeenCalled()
    expect(report).toMatchObject({ purged: 0, purgeFailed: 1 })
  })

  it('removes files in batches of at most one hundred', async () => {
    const paths = Array.from({ length: 250 }, (_, index) => ({
      storage_bucket: 'cvs',
      storage_path: `${index}/cv.pdf`,
    }))
    const admin = adminDb({
      dueOrganizations: stub(() => ok([{ due_organization_id: ORG }])),
      storagePaths: stub(() => ok(paths)),
    })

    await runMaintenance(admin, mailer(), SITE)

    expect(vi.mocked(admin.removeObjects).mock.calls.map((call) => call[1].length)).toEqual([
      100, 100, 50,
    ])
  })

  it('removes the accounts the database lists, and reports how many', async () => {
    const admin = adminDb({
      staleAccounts: stub(() => ok([{ stale_user_id: 'u-1' }, { stale_user_id: 'u-2' }])),
    })

    const report = await runMaintenance(admin, mailer(), SITE)

    expect(admin.staleAccounts).toHaveBeenCalledWith(20)
    expect(admin.deleteAccount).toHaveBeenCalledTimes(2)
    expect(admin.deleteAccount).toHaveBeenCalledWith('u-1')
    expect(admin.deleteAccount).toHaveBeenCalledWith('u-2')
    expect(report.accountsRemoved).toBe(2)
    expect(report.accountsFailed).toBe(0)
  })

  it('removes nothing when the database lists nothing', async () => {
    const admin = adminDb()

    const report = await runMaintenance(admin, mailer(), SITE)

    expect(admin.deleteAccount).not.toHaveBeenCalled()
    expect(report.accountsRemoved).toBe(0)
  })

  it('keeps going when one account cannot be removed, without leaking why', async () => {
    const admin = adminDb({
      staleAccounts: stub(() => ok([{ stale_user_id: 'u-1' }, { stale_user_id: 'u-2' }])),
      deleteAccount: vi
        .fn<AdminDb['deleteAccount']>()
        .mockResolvedValueOnce({ error: { message: 'secret internal detail' } })
        .mockResolvedValueOnce({ error: null }),
    })

    const report = await runMaintenance(admin, mailer(), SITE)

    expect(report.accountsFailed).toBe(1)
    expect(report.accountsRemoved).toBe(1)
    expect(JSON.stringify(report)).not.toContain('secret')
  })

  it('never deletes an account itself when the list cannot be read', async () => {
    const admin = adminDb({ staleAccounts: stub(() => fail('42501', 'denied')) })

    await expect(runMaintenance(admin, mailer(), SITE)).rejects.toMatchObject({ status: 403 })
    expect(admin.deleteAccount).not.toHaveBeenCalled()
  })

  it('keeps going when one organization fails', async () => {
    const admin = adminDb({
      dueOrganizations: stub(() =>
        ok([
          { due_organization_id: ORG },
          { due_organization_id: '2b000000-0000-4000-8000-000000000002' },
        ]),
      ),
      purge: vi
        .fn<AdminDb['purge']>()
        .mockImplementationOnce(() => fail('P0001', 'boom'))
        .mockImplementation(() => ok(null)),
    })

    const report = await runMaintenance(admin, mailer(), SITE)

    expect(report).toMatchObject({ purged: 1, purgeFailed: 1 })
  })

  it('queues reminders first and reports how many', async () => {
    const admin = adminDb({ queueDeletionReminders: stub(() => ok(2)) })

    expect((await runMaintenance(admin, mailer(), SITE)).reminders).toBe(2)
  })
})
