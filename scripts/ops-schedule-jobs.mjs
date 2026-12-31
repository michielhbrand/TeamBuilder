const USAGE = `Usage: npm run ops:schedule-jobs -- --project-ref <ref> [--every <minutes>] [--unschedule]

Prints SQL that makes the database call the organization-maintenance Edge Function on a schedule.
That function sends queued e-mails (admin granted, ownership transfers, deletion notices and
reminders), queues the day 3 and day 6 deletion reminders, and purges organizations whose seven day
grace period is over. Nothing is sent anywhere by this script: review the SQL, then paste it into the
Supabase SQL editor of the matching project (staging or production).

Before running the SQL, store the secret once (the same value as the MAINTENANCE_SECRET function
secret): Supabase dashboard, Database, Vault, Add new secret, name it maintenance_secret. The SQL
reads it from the Vault, so the secret is never written into a query, a job definition, or a log.

  --project-ref  The 20 character project reference (Project Settings, General).
  --every        Minutes between runs, 1 to 59 (default 5).
  --unschedule   Print SQL that removes the job instead.
`

const JOB_NAME = 'organization-maintenance'

function parseArgs(argv) {
  const args = { unschedule: false }

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]

    if (flag === '--unschedule') {
      args.unschedule = true
    } else if (flag === '--project-ref' || flag === '--every') {
      const value = argv[index + 1]

      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${flag} needs a value.`)
      }

      args[flag === '--project-ref' ? 'projectRef' : 'every'] = value
      index += 1
    } else {
      throw new Error(`Unknown option ${flag}.`)
    }
  }

  return args
}

export function buildScheduleSql(args) {
  if (args.unschedule) {
    return `-- Remove the organization maintenance schedule.
select cron.unschedule(jobname) from cron.job where jobname = '${JOB_NAME}';
`
  }

  const projectRef = (args.projectRef ?? '').trim().toLowerCase()

  if (!/^[a-z0-9]{20}$/.test(projectRef)) {
    throw new Error('--project-ref must be the 20 character project reference.')
  }

  const rawEvery = args.every ?? '5'

  if (!/^[0-9]{1,2}$/.test(rawEvery) || Number(rawEvery) < 1 || Number(rawEvery) > 59) {
    throw new Error('--every must be a whole number of minutes from 1 to 59.')
  }

  const every = Number(rawEvery)
  const url = `https://${projectRef}.supabase.co/functions/v1/${JOB_NAME}`

  return `-- Run the organization maintenance Edge Function every ${every} minute${every === 1 ? '' : 's'}.
-- Prerequisite: a Vault secret named maintenance_secret (see the script help).
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'maintenance_secret') then
    raise exception 'Create the Vault secret maintenance_secret first (Database, Vault).';
  end if;
end;
$$;

select cron.unschedule(jobname) from cron.job where jobname = '${JOB_NAME}';

select cron.schedule(
  '${JOB_NAME}',
  '*/${every} * * * *',
  $job$
    select net.http_post(
      url := '${url}',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-maintenance-secret',
          (select decrypted_secret from vault.decrypted_secrets where name = 'maintenance_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 20000
    );
  $job$
);

select jobname, schedule, active from cron.job where jobname = '${JOB_NAME}';
`
}

function main() {
  const argv = process.argv.slice(2)

  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE)
    return
  }

  try {
    process.stdout.write(buildScheduleSql(parseArgs(argv)))
  } catch (caught) {
    console.error(caught instanceof Error ? caught.message : 'The SQL could not be created.')
    console.error('')
    console.error(USAGE)
    process.exit(1)
  }
}

main()
