export const MIN_PASSWORD_LENGTH = 12

// The hosted login service stores passwords with bcrypt, which ignores everything after 72 bytes.
// Refusing longer ones is clearer than silently shortening them.
const MAX_PASSWORD_BYTES = 72

export function passwordProblems(value: string, email = ''): string[] {
  const problems: string[] = []

  if (value.length < MIN_PASSWORD_LENGTH) {
    problems.push(`Use at least ${MIN_PASSWORD_LENGTH} characters`)
  }

  if (new TextEncoder().encode(value).byteLength > MAX_PASSWORD_BYTES) {
    problems.push('Use at most 72 characters')
  }

  if (!/[a-z]/.test(value)) {
    problems.push('Add a lowercase letter')
  }

  if (!/[A-Z]/.test(value)) {
    problems.push('Add an uppercase letter')
  }

  if (!/\d/.test(value)) {
    problems.push('Add a number')
  }

  if (!/[^A-Za-z0-9\s]/.test(value)) {
    problems.push('Add a symbol such as ! or #')
  }

  const localPart = email.split('@')[0]?.trim().toLowerCase() ?? ''

  if (localPart.length >= 4 && value.toLowerCase().includes(localPart)) {
    problems.push('Do not include your email name')
  }

  return problems
}

export function passwordRule(getEmail: () => string = () => '') {
  return (value: string): true | string => {
    if (!value) {
      return 'Password is required'
    }

    return passwordProblems(value, getEmail())[0] ?? true
  }
}
