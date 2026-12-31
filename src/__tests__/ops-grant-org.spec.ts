import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, ['scripts/ops-grant-org.mjs', ...args], {
    encoding: 'utf8',
  })

  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('ops-grant-org', () => {
  it('prints idempotent SQL for a valid address', () => {
    const result = run('--email', '  Client@Example.COM ', '--note', 'Acme pilot')

    expect(result.status).toBe(0)
    expect(result.stdout).toContain("values ('client@example.com', 1, 'Acme pilot')")
    expect(result.stdout).toContain('set remaining = excluded.remaining')
    expect(result.stdout).not.toContain('remaining + ')
  })

  it('sets the allowance to the requested count', () => {
    expect(run('--email', 'a@example.com', '--count', '3').stdout).toContain("'a@example.com', 3,")
  })

  it('revokes by setting the allowance to zero', () => {
    expect(run('--email', 'a@example.com', '--revoke').stdout).toContain("'a@example.com', 0,")
  })

  it('doubles single quotes in notes so the statement cannot be broken out of', () => {
    const result = run('--email', 'a@example.com', '--note', "x'); drop table public.boards; --")

    expect(result.status).toBe(0)
    expect(result.stdout).toContain("'x''); drop table public.boards; --'")
  })

  it('prints the usage text and no SQL when called without options', () => {
    const result = run()

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Usage:')
    expect(result.stdout).not.toContain('insert into')
  })

  it.each([
    ['an invalid address', ['--email', 'not-an-address']],
    ['an address with a quote', ['--email', "o'brien@example.com"]],
    ['an address with a space', ['--email', 'a b@example.com']],
    ['an address with a semicolon', ['--email', 'a;b@example.com']],
    ['a negative count', ['--email', 'a@example.com', '--count', '-1']],
    ['a count above the maximum', ['--email', 'a@example.com', '--count', '21']],
    ['a fractional count', ['--email', 'a@example.com', '--count', '1.5']],
    ['a control character in the note', ['--email', 'a@example.com', '--note', 'a\nb']],
    ['a note over 200 characters', ['--email', 'a@example.com', '--note', 'x'.repeat(201)]],
    ['an unknown option', ['--email', 'a@example.com', '--drop']],
    ['a missing value', ['--email']],
  ])('refuses %s and prints no SQL', (_label, args) => {
    const result = run(...(args as string[]))

    expect(result.status).toBe(1)
    expect(result.stdout).not.toContain('insert into')
  })
})
