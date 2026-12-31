import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildPolicy,
  inlineScriptsOf,
  injectPolicy,
  sha256Source,
  supabaseOrigin,
} from '../../scripts/csp.mjs'

const sourceHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
const policy = (url = 'https://abcdefghijklmnopqrst.supabase.co'): string =>
  buildPolicy({ supabaseUrl: url, inlineScripts: inlineScriptsOf(sourceHtml) })

const directive = (text: string, name: string): string[] =>
  (text.split('; ').find((part) => part.startsWith(`${name} `)) ?? '').split(' ').slice(1)

describe('content security policy', () => {
  it('runs only our own scripts: no eval, no inline except the hashed boot script', () => {
    const scripts = directive(policy(), 'script-src')

    expect(scripts).toContain("'self'")
    expect(scripts).not.toContain("'unsafe-inline'")
    expect(scripts).not.toContain("'unsafe-eval'")
    expect(scripts.filter((item) => item.startsWith("'sha256-"))).toHaveLength(1)
  })

  it('hashes exactly the inline script that is in index.html', () => {
    const inline = inlineScriptsOf(sourceHtml)

    expect(inline).toHaveLength(1)
    expect(directive(policy(), 'script-src')).toContain(sha256Source(inline[0] ?? ''))
  })

  it('breaks out of a frame, because a meta policy cannot carry frame-ancestors', () => {
    const boot = inlineScriptsOf(sourceHtml)[0] ?? ''

    expect(boot).toContain('window.top !== window.self')
    expect(boot).toContain('window.top.location.replace')
    expect(directive(policy(), 'script-src')).toContain(sha256Source(boot))
  })

  it('a changed boot script no longer matches the old hash', () => {
    const changed = sha256Source(`${inlineScriptsOf(sourceHtml)[0]} // edited`)

    expect(directive(policy(), 'script-src')).not.toContain(changed)
  })

  it('denies everything by default and lets only the project talk to the network', () => {
    const text = policy()

    expect(directive(text, 'default-src')).toEqual(["'none'"])
    expect(directive(text, 'object-src')).toEqual(["'none'"])
    expect(directive(text, 'base-uri')).toEqual(["'self'"])
    expect(directive(text, 'form-action')).toEqual(["'self'"])
    expect(directive(text, 'connect-src')).toEqual([
      "'self'",
      'https://abcdefghijklmnopqrst.supabase.co',
      'wss://abcdefghijklmnopqrst.supabase.co',
      'https://api.pwnedpasswords.com',
    ])
    expect(directive(text, 'frame-src')).toEqual([
      'https://abcdefghijklmnopqrst.supabase.co',
      'blob:',
    ])
  })

  it('never allows a wildcard or a plain http origin for a hosted project', () => {
    const text = policy()

    expect(text).not.toMatch(/\*/)
    expect(text).not.toMatch(/http:\/\/(?!localhost|127\.0\.0\.1)/)
  })

  it('refuses to build with a missing, malformed, or insecure project address', () => {
    for (const bad of ['', 'not a url', 'http://evil.example', 'javascript:alert(1)']) {
      expect(() => policy(bad)).toThrow('VITE_SUPABASE_URL must be an https address')
    }
  })

  it('allows localhost for local development builds', () => {
    expect(supabaseOrigin('http://127.0.0.1:54321')).toBe('http://127.0.0.1:54321')
    expect(supabaseOrigin('http://localhost:54321/')).toBe('http://localhost:54321')
    expect(supabaseOrigin('https://x.supabase.co/rest/v1')).toBe('https://x.supabase.co')
  })

  it('is written into the page before any script, and survives quoting', () => {
    const html = injectPolicy(sourceHtml, policy())

    expect(html.indexOf('Content-Security-Policy')).toBeGreaterThan(-1)
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script'))
    expect(html.match(/content="([^"]*)"/g)?.some((item) => item.includes("'self'"))).toBe(true)
  })
})
