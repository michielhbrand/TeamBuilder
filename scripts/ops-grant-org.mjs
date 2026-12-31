const USAGE = `Usage: npm run ops:grant-org -- --email <address> [--count <n>] [--note <text>] [--revoke]

Prints SQL that sets how many organizations <address> may create. Nothing is sent anywhere: review
the SQL, then paste it into the Supabase SQL editor of the right project (staging or production).

  --email    The person's e-mail address (letters, digits and . _ % + - only).
  --count    The allowance after running the SQL (default 1, maximum 20). Running the same command
             twice is harmless: it sets the allowance, it does not add to it.
  --note     A short reminder for yourself, for example the client name (max 200 characters).
  --revoke   Set the allowance to 0.
`

const EMAIL_PATTERN = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/

function parseArgs(argv) {
  const args = { revoke: false }

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]

    if (flag === '--revoke') {
      args.revoke = true
    } else if (flag === '--email' || flag === '--count' || flag === '--note') {
      const value = argv[index + 1]

      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${flag} needs a value.`)
      }

      args[flag.slice(2)] = value
      index += 1
    } else {
      throw new Error(`Unknown option ${flag}.`)
    }
  }

  return args
}

function quote(value) {
  return `'${value.replace(/'/g, "''")}'`
}

export function buildGrantSql(args) {
  const email = (args.email ?? '').trim().toLowerCase()

  if (!EMAIL_PATTERN.test(email) || email.length > 254) {
    throw new Error('Enter a valid e-mail address with --email.')
  }

  const rawCount = args.revoke ? '0' : (args.count ?? '1')

  if (!/^[0-9]{1,2}$/.test(rawCount) || Number(rawCount) > 20) {
    throw new Error('--count must be a whole number from 0 to 20.')
  }

  const note = (args.note ?? '').trim()

  if (note.length > 200 || [...note].some((char) => char.charCodeAt(0) < 32 || char === '\u007f')) {
    throw new Error('--note must be at most 200 characters and contain no control characters.')
  }

  const count = Number(rawCount)

  return `-- Organization creation allowance for ${email}: ${count}
-- Run in the Supabase SQL editor of the intended project only.
insert into private.creation_grants (email, remaining, note)
values (${quote(email)}, ${count}, ${quote(note)})
on conflict (email) do update
  set remaining = excluded.remaining,
      note = case when excluded.note = '' then private.creation_grants.note else excluded.note end;

select email, remaining, note, granted_at
from private.creation_grants
where email = ${quote(email)};
`
}

function main() {
  const argv = process.argv.slice(2)

  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE)
    return
  }

  try {
    process.stdout.write(buildGrantSql(parseArgs(argv)))
  } catch (caught) {
    console.error(caught instanceof Error ? caught.message : 'The SQL could not be created.')
    console.error('')
    console.error(USAGE)
    process.exit(1)
  }
}

main()
