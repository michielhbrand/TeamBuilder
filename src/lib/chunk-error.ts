// A page that stays open across a new deploy still points at the old build files, which GitHub Pages no
// longer serves. Opening any screen that was not loaded yet then fails with one of these messages, and
// without handling it the person is left on the same screen with no explanation.
const STALE_BUILD =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css|loading chunk [\w-]+ failed/i

export function isStaleBuildError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''

  return STALE_BUILD.test(message)
}

export const RELOAD_FLAG = 'teambuilder.reloadedForNewVersion'

// Reload once per stale page. If the reload does not fix it (a real outage), the flag stops a loop and
// the caller shows a message instead.
export function shouldReloadForNewVersion(
  error: unknown,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
): boolean {
  if (!isStaleBuildError(error)) {
    return false
  }

  try {
    if (storage.getItem(RELOAD_FLAG)) {
      return false
    }

    storage.setItem(RELOAD_FLAG, '1')
    return true
  } catch {
    return false
  }
}

export const OPEN_FAILED_MESSAGE =
  'TeamBuilder could not open your workspace. Reload the page and try again. If it keeps happening, check your connection.'
