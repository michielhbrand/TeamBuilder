export function sha256Source(script: string): string
export function supabaseOrigin(url: string): string | null
export function buildPolicy(input: { supabaseUrl: string; inlineScripts: string[] }): string
export function injectPolicy(html: string, policy: string): string
export function inlineScriptsOf(html: string): string[]
