import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildPolicy, inlineScriptsOf, injectPolicy } from './csp.mjs'

const dist = join(process.cwd(), 'dist')
const indexPath = join(dist, 'index.html')

// The policy is written into the page itself because GitHub Pages cannot send response headers. It is
// computed from the finished page (the hashes of its inline scripts) and the project's address, so it
// cannot drift from either. Set CSP_DISABLED=1 to build without it, for example to debug a violation.
if (process.env.CSP_DISABLED !== '1') {
  const html = await readFile(indexPath, 'utf8')
  const policy = buildPolicy({
    supabaseUrl: process.env.VITE_SUPABASE_URL ?? '',
    inlineScripts: inlineScriptsOf(html),
  })

  await writeFile(indexPath, injectPolicy(html, policy))
  console.log('Added the Content Security Policy to index.html.')
}

await copyFile(indexPath, join(dist, '404.html'))
await writeFile(join(dist, '.nojekyll'), '')

console.log('Created dist/404.html and dist/.nojekyll for GitHub Pages.')
