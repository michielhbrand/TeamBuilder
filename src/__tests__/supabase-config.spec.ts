import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const config = readFileSync('supabase/config.toml', 'utf8')

function apiSchemas(): string[] {
  const list = config.match(/^\[api\][\s\S]*?^schemas\s*=\s*\[([^\]]*)\]/m)?.[1] ?? ''

  return [...list.matchAll(/"([^"]+)"/g)].map((item) => item[1] ?? '')
}

describe('supabase config guards', () => {
  it('does not expose the private schema through the Data API', () => {
    const schemas = apiSchemas()

    expect(schemas).toContain('public')
    expect(schemas).not.toContain('private')
  })

  it('keeps public sign-up and anonymous sign-in disabled', () => {
    expect(config).toMatch(/^enable_signup\s*=\s*false/m)
    expect(config).toMatch(/^enable_anonymous_sign_ins\s*=\s*false/m)
  })
})
