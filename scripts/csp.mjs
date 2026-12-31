// Content Security Policy for the built site. GitHub Pages cannot send response headers, so the policy
// is written into index.html as a <meta> tag by `npm run build` (see vite.config.ts). A meta policy cannot
// use frame-ancestors, report-uri, or sandbox: see docs/ARCHITECTURE.md ("Content Security Policy").
import { createHash } from 'node:crypto'

export function sha256Source(script) {
  return `'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`
}

export function supabaseOrigin(url) {
  try {
    const parsed = new URL(url)

    return parsed.protocol === 'https:' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost'
      ? parsed.origin
      : null
  } catch {
    return null
  }
}

// `inlineScripts` are the exact texts of the inline <script> blocks in the page; each gets a hash, so
// nothing else can run inline.
export function buildPolicy({ supabaseUrl, inlineScripts }) {
  const supabase = supabaseOrigin(supabaseUrl)

  if (!supabase) {
    throw new Error('VITE_SUPABASE_URL must be an https address (or localhost) to build a policy.')
  }

  const socket = supabase.replace(/^http/, 'ws')

  const directives = {
    'default-src': ["'none'"],
    'script-src': ["'self'", "'wasm-unsafe-eval'", ...inlineScripts.map(sha256Source)],
    'worker-src': ["'self'"],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', supabase],
    // Vite inlines small fonts as data: URIs. A font cannot run code, so data: is safe here.
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", supabase, socket, 'https://api.pwnedpasswords.com'],
    'frame-src': [supabase, 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'manifest-src': ["'self'"],
  }

  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ')
}

export function injectPolicy(html, policy) {
  const tag = `<meta http-equiv="Content-Security-Policy" content="${policy.replace(/"/g, '&quot;')}" />`

  // The policy must come before any script so it applies to everything below it.
  return html.replace(/<head>/i, `<head>\n    ${tag}`)
}

export function inlineScriptsOf(html) {
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(
    (match) => match[1] ?? '',
  )
}
