import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, ['scripts/ops-schedule-jobs.mjs', ...args], {
    encoding: 'utf8',
  })

  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const REF = 'abcdefghij0123456789'

describe('ops-schedule-jobs', () => {
  it('prints SQL that reads the secret from the Vault and never contains it', () => {
    const result = run('--project-ref', REF)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain(
      `https://${REF}.supabase.co/functions/v1/organization-maintenance`,
    )
    expect(result.stdout).toContain(
      "from vault.decrypted_secrets where name = 'maintenance_secret'",
    )
    expect(result.stdout).toContain("'*/5 * * * *'")
    expect(result.stdout).toContain('cron.unschedule')
    expect(result.stdout).toMatch(/raise exception 'Create the Vault secret/)
  })

  it('accepts an interval', () => {
    expect(run('--project-ref', REF.toUpperCase(), '--every', '15').stdout).toContain(
      "'*/15 * * * *'",
    )
  })

  it('prints the removal SQL', () => {
    const result = run('--unschedule')

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('cron.unschedule')
    expect(result.stdout).not.toContain('cron.schedule(')
  })

  it('prints the usage text without options', () => {
    const result = run()

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Usage:')
    expect(result.stdout).not.toContain('net.http_post')
  })

  it.each([
    ['a missing project ref', ['--every', '5']],
    ['a short project ref', ['--project-ref', 'abc']],
    ['a project ref with a quote', ['--project-ref', "abcdefghij0123456'89"]],
    ['a project ref with a dot', ['--project-ref', 'abcdefghij0123456.89']],
    ['an interval of zero', ['--project-ref', REF, '--every', '0']],
    ['an interval over 59', ['--project-ref', REF, '--every', '60']],
    ['a fractional interval', ['--project-ref', REF, '--every', '1.5']],
    ['an interval with text', ['--project-ref', REF, '--every', "5'; drop table x; --"]],
    ['an unknown option', ['--project-ref', REF, '--drop']],
    ['a missing value', ['--project-ref']],
  ])('refuses %s and prints no SQL', (_label, args) => {
    const result = run(...(args as string[]))

    expect(result.status).toBe(1)
    expect(result.stdout).not.toContain('net.http_post')
  })
})
