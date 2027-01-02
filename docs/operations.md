# Operations

Running an OSMLS installation: starting one, backup and recovery, monitoring, and what committing listing changes one at a time was measured to cost.

[Back to the README](../README.md)

## Starting an installation

The [installation guide](installation.md) goes step by step through installing, HTTPS,
email, upgrading, going back and restoring. This is what lies behind it.

- **The first administrator is made once.** When there is any member, of any kind,
  `pnpm admin:create` changes nothing. An administrator adds everyone else under **Members**
  ([administration guide](administration.md)).
- **It refuses weak settings:** no `BETTER_AUTH_SECRET`, a short one, or the sample
  published in this repository, and no `BETTER_AUTH_URL`.
- **It does not start with a secret anyone can read.** `pnpm start`, which the Docker
  setup uses, refuses the published sample or none at all, every time and not only on the
  first day. Only `OSMLS_DEMONSTRATION=yes`, which `docker-compose.demo.yml` sets, lets it
  by: never set it on an installation of your own. Changing the secret signs everyone out and, less visibly, forgets which
  addresses asked not to be emailed ([below](#backup-and-recovery)). Running `next start`
  directly skips the check.
- **An image holds what was in the folder it was built from,** apart from what
  `.dockerignore` names. Settings, data and `*.local.md` notes are left out. Check before
  giving an image to anyone if you keep other private files there.
- **Demonstration data is never added** unless it is asked for, and not to an
  installation that has a member. `docker-compose.demo.yml` is the demonstration.

### Restoring an administrator

For an administrator who cannot sign in, when email is off or does not reach them and no
other administrator can send them a link:

```bash
docker compose exec app pnpm admin:restore --email pat@example.org
```

It prints a link with which they choose a new password. It works once, for 24 hours.

- **Everything that could get into the account before stops working at once:** the old
  password, any earlier link, and everywhere it was signed in.
- **Their second step at sign-in goes too,** with any device they trusted and any face or
  fingerprint sign-in: an administrator who has lost their authenticator has nobody else to
  reset it. Where the MLS requires a
  second step of staff, they set a new one up on their way in.
- **Only someone who is an administrator now:** active staff who hold "Manage staff". It
  makes no one an administrator, and reinstates no one who is suspended. Given anyone
  else, or no address, it changes nothing and lists the administrators there are.
- **It is recorded** on that member's page as "Access Restored".

### Signing everyone out

For the day an installation changes hands, and straight after a backup is restored,
before anyone is let in ([changing who runs OSMLS](handoff.md)). A backup is of the whole
database, and that includes who was signed in when it was made.

```bash
docker compose run --rm app pnpm sessions:end          # says how many sessions are open, and changes nothing
docker compose run --rm app pnpm sessions:end --yes    # ends them, and says how many
```

- **Everyone is signed out, everywhere, at once,** and signs in again.
- **Nothing else is changed.** Nobody's password, second step or face or fingerprint
  sign-in is touched: those are changed one account at a time, by the member or by staff
  ([administration guide](administration.md#sign-ins-and-account-security)).
- **It needs only the database,** so it works while OSMLS is stopped and before it is
  first started.
- **It is not recorded,** and it does not say who ran it. Whoever can run it already has
  the database.

## Backup and recovery

One command backs up the
database and the photo and document files together, and another restores them.

**What this does and does not show.** The maintainer's hosted instance is a demonstration
with synthetic data, and no backups are arranged for it. The backup and
restore mechanism is proved locally, by a drill in the test suite that destroys a
database and its files and restores them. That shows the mechanism works. It does
not show that any installation is protected: whether backups run, where they are
kept, and whether they are encrypted are for the installation to arrange. A copy
of each backup elsewhere is made and checked only where the installation has set
one up (see "A copy somewhere else" below).

```bash
pnpm backup                                             # one backup, into BACKUP_DIR (default ./data/backups)
pnpm backup:check ./data/backups/backup-20261121T010203Z-ab12cd   # is it whole, and can this version restore it? Changes nothing
pnpm restore ./data/backups/backup-20261121T010203Z-ab12cd   # into an empty database and an empty media folder
pnpm db:migrate                                         # after a restore: brings an older backup's schema forward
```

**What is saved.** One backup is one folder: the database as one consistent
snapshot; every photo and document file that snapshot refers to, photos of private
drafts included; and a manifest
with the time, the application and schema versions, the number of records in each
table, and each file's size and hash.

**What is not saved, and must be kept with the backups.** The installation's
configuration, in particular `BETTER_AUTH_SECRET`. It is not in a backup, and
should be kept separately and securely. Restoring with a different one ends
everyone's session and, less visibly, stops the list of addresses that asked not to
be emailed from matching, so those people could be emailed again. `DATABASE_URL`,
`MEDIA_DIR`, and the mail settings are needed too, and can be set afresh.

**The database and the files, together.** A backup is a state the system was
actually in: every photo and document record with its file.

- The files copied are the ones the database snapshot refers to, read from that
  same snapshot.
- A file is never changed once written. Every upload goes under a new name, and
  replacing a document writes a new file.
- A file is not deleted when its record is. Files no record refers to are deleted
  only by a sweep that `pnpm backup` runs after its backup has completed.
- The application stays in use while a backup runs. There is no maintenance pause.

**What that means for deleting.** Removing a photo, or removing or replacing a
document, takes it out of the application at once: no one is served it again. Its
file stays on disk until the next backup run's sweep, and stays inside backups
until they are pruned. Deleting a document does not make it unrecoverable at once.

**Complete or not at all.** A backup is written under a name that marks it
incomplete, checked against its manifest, and only then given its final name. One
that fails part-way leaves nothing behind, is never listed or restored from, and
causes nothing to be pruned. One backup runs at a time; another started meanwhile,
and the pruning and the sweep, wait for it.

**Uploads and the sweep.** An upload holds a lock from before it writes its file
until its record is committed, and the sweep waits for that lock. So the sweep
never deletes the file of an upload still in progress, however long it takes. An
upload never waits for a backup.

**The sweep needs the media folder to be one database's alone.** The sweep
deletes every file its own database does not refer to, so if two databases used
one folder, each would delete the other's files. It therefore deletes nothing
until the folder has been given to its database:

```bash
pnpm media:claim                               # the database in DATABASE_URL, the folder in MEDIA_DIR
docker compose run --rm backup pnpm media:claim   # the same, for the Docker Compose setup
```

- Until then `pnpm backup` still takes and prunes backups, says the files were
  not swept and why, and removed files stay on disk.
- A folder given to one database cannot be given to another, is not swept by
  another, and refuses another's uploads.
- Restoring gives the restored folder to the restored database.
- The Docker Compose setup shares `./data/media` with local development, which
  uses a different database. Give the folder to one of them only if the other is
  not used, or point one of them at a folder of its own with `MEDIA_DIR`.
- The folder is tied to the database server and database name. A database moved
  to a new server other than by `pnpm restore` is a different database to this
  check: remove `.osmls-media-belongs-to` from the folder and claim it again.

**Where and how often.** `pnpm backup` writes to `BACKUP_DIR` on the same machine
and keeps the newest `BACKUP_KEEP` complete backups (14 unless set). The Docker
Compose setup runs it when it starts and then once a day, each a day after the
last one began, however long that one took. Until an installation sets up a copy somewhere
else, losing the disk loses the backups with the data. Encrypting backups is not
done: it is possible, and is left out by choice.

**A copy somewhere else.** Set two commands, and `pnpm backup` copies each backup
that succeeds to wherever you keep copies, and shows that the copy is good:

```bash
# in the settings file: both, or neither
BACKUP_COPY_COMMAND='cp -R "$OSMLS_BACKUP_DIR" "/mnt/elsewhere/$OSMLS_BACKUP_NAME"'
BACKUP_FETCH_COMMAND='cp -R "/mnt/elsewhere/$OSMLS_BACKUP_NAME/." "$OSMLS_FETCH_DIR"'
```

- **The first copies the backup; the second brings the copy back.** A copy command
  that ends without an error shows only that the command ended. It does not show
  that the place it copied to holds a backup that can be restored. So OSMLS then
  runs the second command, which must fill an empty folder with what the backup's
  folder held, and checks what came back exactly as `pnpm backup:check` does. It
  must also be the very backup that was just made, not an older one. Only then is
  the copy recorded as made.
- **Where it goes, and with what, is yours.** OSMLS talks to no storage service.
  The examples copy to a disk mounted from another machine; any tool that copies a
  folder somewhere and can bring it back will do. Each command is run by the shell
  and is given `OSMLS_BACKUP_NAME`; the first is also given `OSMLS_BACKUP_DIR`, the
  backup's folder, and the second `OSMLS_FETCH_DIR`, the empty folder to fill.
- **What your tool needs is yours to give it,** such as its own settings or
  credentials. The commands are not given the application's own secrets:
  `BETTER_AUTH_SECRET`, `DATABASE_URL`, `OSMLS_DB_PASSWORD`, `SMTP_URL`,
  `AI_API_KEY`, `DEMO_PASSWORD` and `TEST_DATABASE_URL`. Their output goes to the
  backup command's own output and is not recorded by OSMLS.
- **A copy that fails takes nothing from the backup.** The backup is complete and
  recorded before the copy begins, and stays. `pnpm backup` then exits with an
  error, so that whatever runs it can tell.
- **You are told.** A copy that failed, and no good copy for longer than
  `BACKUP_COPY_OVERDUE_HOURS` (26 unless set), are each recorded, shown on the
  Operations screen and emailed as the other conditions under
  [Monitoring](#monitoring) are. Setting only one of the two commands counts as a
  copy that failed. An installation with neither set is told nothing: the screen
  says that no copy is kept elsewhere.
- **Set it up, then run `pnpm backup` once** and read what it says. A copy is
  overdue when none has been made and checked for 26 hours, counted, until the
  first one, from the first thing this installation recorded. So on an
  installation that has been running longer than that, a copy is overdue as soon
  as the two commands are set and until the first copy is made; on a new one, not
  until 26 hours have passed.
- **It needs room and time.** The copy is brought back beside the backups, so
  `BACKUP_DIR` needs room for one more backup while it is checked; it is deleted
  afterwards. One backup and its copy run at a time, and the next backup waits for
  them. A command that has not ended after 12 hours is stopped, and the copy has
  failed.
- **Old copies are not deleted by OSMLS.** `BACKUP_KEEP` is for this machine's
  backups. How many copies are kept elsewhere is for that place to settle.
- **In the Docker Compose setup** the commands run inside the `backup` container,
  so the tool and the place it copies to must be reachable from there.

**What a restore loses.** Everything since the last completed backup. There is no
point-in-time recovery.

**Restoring.**

- The backup is checked against its manifest first; one that does not match, or has
  a file missing or altered, is refused.
- The database and the media folder must both be empty. Nothing is overwritten.
- A backup made at a schema this version of the application does not know (one made
  by a newer version) is refused. One made by an older version is restored as it
  was, and `pnpm db:migrate` then brings it forward.
- Afterwards the result is checked against the manifest, record for record and file
  for file.

**The tools.** Backup and restore use PostgreSQL's own `pg_dump` and `pg_restore`,
which must be of the server's major version. The Docker image has them. Where the
ones on the `PATH` are another version, as on many developers' machines, the same
tools are run from the PostgreSQL Docker image of the server's version;
`OSMLS_PG_TOOLS=path` or `=docker` settles it without looking.

Not included: encrypting backups, deleting old copies kept elsewhere,
point-in-time recovery, and restoring part of a backup.

A backup is for carrying on with OSMLS. For an MLS that is leaving, see
[the full export](data-exchange.md#taking-everything-out-the-full-export).

## Monitoring

The installation watches itself and tells someone when something is wrong. It is
proved locally, like backup and recovery, and that is all it shows.

**What it cannot do.** It runs inside the installation and records in its
database. It cannot tell you that the machine is off, that the database is
unreachable, or that the scheduled command which does the reporting has stopped.
A monitor outside the installation is needed for those, and is not part of OSMLS.
The health checks are what it would call.

**Health checks.** Two addresses, open without sign-in, that answer only
`{"status":"ok"}` or `{"status":"not ok"}`:

| Address | Says ok when | Otherwise |
| --- | --- | --- |
| `/api/health/live` | The application process answers. It checks nothing else. | No answer |
| `/api/health/ready` | The database answers, its schema is the version this application expects, and the media folder can be written to. | 503 |

Backups are not part of "ready". An overdue backup is reported; it is no reason
to take a working application out of service.

**What is recorded.** Every run of `pnpm backup` and of the scheduled command
(`pnpm alerts:send`) records when it ran and how it ended. The scheduled command
records each of its tasks: expiring listings whose agreements have ended, telling
their agents, sending alerts, tidying expired links, and tidying import previews.
Listings are expired first, so that an alert sent in the same run reports them. One task failing does not stop the others. A run that found
another already running is recorded as skipped, and is not counted as a run.

**What is reported.** At the end of each scheduled run, these are checked and
emailed to the address in `OPS_EMAIL`:

| Condition | Begins when | Ends when |
| --- | --- | --- |
| Backup overdue | No backup has succeeded in 26 hours (`BACKUP_OVERDUE_HOURS`) | A backup succeeds |
| Backup failed | The latest backup run recorded a failure | A backup succeeds |
| Copy of the backup elsewhere overdue | A copy elsewhere is set up, and none has been made and checked in 26 hours (`BACKUP_COPY_OVERDUE_HOURS`) | A copy is made and checked |
| Copy of the backup elsewhere failed | The latest copy could not be made, could not be brought back, or was not the whole backup when it was | A copy is made and checked |
| Scheduled run failed | A task of the run did not finish | A later run's tasks all finish |
| Alerts failing | At least one alert email was refused, may not have arrived, was paused after repeated failures, or could not be prepared | A later run sends at least one alert with none failing |
| Media folder not writable | Photos and documents cannot be stored | They can |

- One email when a condition begins, one every 24 hours while it lasts, and one
  when it ends.
- A run whose alerts were not all sent is recorded as failed, with the counts.
- A run with no alerts to send says nothing about whether mail works, so it
  neither begins nor ends "alerts failing".
- With `OPS_EMAIL` unset, nothing is emailed; the conditions are still recorded
  and shown.
- If a report cannot be sent, it stays owed and is tried at the next run. The
  reports go through the same mail server as everything else, so if that is what
  has failed, they wait until it is back.

**What is not emailed.**

- The database is unavailable, or its schema is another version's. The scheduled
  command then runs no task, writes one error line to its log
  (`"event":"scheduled-run-refused"`), and exits with an error. What has already
  been reported is itself recorded in the database, so no email can be promised.
  The readiness check answers not ok.
- The scheduled command has stopped. Nothing is running to say so. Whether its
  last completed run is more than 2 hours old (`SCHEDULED_OVERDUE_HOURS`) is
  worked out when the status screen is opened, and shown there.

**Status screen.** Staff who hold "Manage settings" have an **Operations**
screen: what is recorded as wrong and when it was last emailed, each readiness
check, the last scheduled run with each task's outcome, the last successful
backup, whether a copy of the backups is kept elsewhere and when one was last
made and checked, and whether the media folder has been given to this database. It does
not exist for anyone else.

**Server errors.** Each server error the application did not handle writes one
line of JSON to the process log (`"event":"server-error"`): a request identifier
made by the application (never one the caller sent), the method, the route's
pattern such as `/listings/[id]`, the kind of error, and the reference shown on
the error page. That line holds no query string, form contents, address, member,
or error message. Next.js also prints the error itself to the log, as it always
has, and an error's message can quote data: treat the process log as sensitive.
Errors are not stored, counted or emailed, and shipping the log anywhere is the
installation's.

Not included: a monitor outside the installation, paging, log shipping, metrics
and dashboards, and watching disk space.

## Performance measurement

Changes to listings are committed one at a time across the whole MLS (see [saved-search activity](agent-workflows.md#saved-search-activity) for why). `pnpm measure` measures what that costs:
how many listing changes are committed a second, how long each takes, and how
long each waits for the lock that puts them in order, as the number of
simultaneous writers grows.

**These are measurements from one run on one laptop. They are not a capacity
figure for any installation, and nothing here was tuned or changed because of
them.**

**How it was measured.**

- The application's own functions for changing a price and entering a listing
  were called directly, by 1 to 64 simultaneous writers. Requests through the web
  server were not measured.
- A synthetic dataset of 10,000 listings, 200 agents and 20 offices, in a
  database the command creates and drops. It is not a model of any MLS.
- Every run started from a copy of the same dataset, with 5 seconds of warm-up
  that is not counted and 20 seconds measured. Each level was run three times.
- Each price-change writer had listings of its own, so writers did not wait on
  each other's listings.
- The application shares 10 database connections. Every level was run that way;
  16, 32 and 64 writers were also run with a connection each.
- Time waiting for the lock was recorded by a trigger that exists only in the
  benchmark's database. Before anything was measured, a change was made to wait
  for a lock held on purpose for 500 ms, and the wait recorded was 507 ms.
- All 93 runs had no failed change, and in each the changes the benchmark
  counted were the transactions, history rows and listings the database
  recorded.

**The machine.** An Apple M1 Max laptop with 10 cores and 64 GB of memory, on
its internal solid-state storage, with PostgreSQL 17.12 in Docker Desktop at its
default settings (`shared_buffers` 128MB, `synchronous_commit` on, `fsync` on).
The benchmark, the application's code and the database all ran on it.

**Price changes, run on 2026-11-21.** Median of three runs; times in
milliseconds. These figures were measured before a later fix that makes every
listing change also read and hold its member's row (see [suspension](administration.md#member-administration-and-access-suspension)).
They have not been measured again since, so they do not include that step.

| Writers | Connections | Committed a second | Time for a change, median | 99th percentile | Wait for the lock, median | 99th percentile |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 10 | 228 | 4.2 | 11.0 | 0.006 | 0.02 |
| 2 | 10 | 764 | 2.5 | 4.3 | 0.005 | 0.2 |
| 4 | 10 | 1,081 | 3.6 | 5.7 | 0.01 | 1.0 |
| 8 | 10 | 1,143 | 6.8 | 10.6 | 3.0 | 5.2 |
| 16 | 10 | 1,130 | 13.7 | 20.9 | 4.8 | 8.2 |
| 32 | 10 | 1,141 | 27.2 | 39.8 | 4.8 | 7.8 |
| 64 | 10 | 1,126 | 54.9 | 101.9 | 4.8 | 7.9 |
| 16 | 16 | 1,094 | 14.1 | 21.5 | 10.1 | 16.1 |
| 32 | 32 | 1,066 | 29.2 | 43.0 | 25.1 | 37.1 |
| 64 | 64 | 1,073 | 57.6 | 99.7 | 53.7 | 92.1 |

New listings and a mix of nine price changes to one new listing gave figures
within about a tenth of these at four writers and above. Every run, with the
lowest and highest of each three, is in
[bench/results/RESULTS.md](../bench/results/RESULTS.md).

**What the figures show, on this machine.**

- The number committed a second rose until about four to eight writers, and from
  there stayed between about 1,050 and 1,230 whatever the number of writers or
  the workload.
- Past that point more writers bought no more changes, only a longer wait for
  each: the time for one change roughly doubled each time the writers doubled.
- With 10 connections, much of the total latency occurred outside the measured
  history-lock wait. Increasing the pool shifted most of the latency into lock
  waiting without improving throughput (a median of 54 ms of 58 ms at 64
  writers), consistent with connection-pool queueing in the smaller-pool runs.
  Time waiting for a connection was not itself measured.

**What they do not show.**

- Whether the lock is what sets the ceiling. The writers and the application's
  code ran in one Node.js process, which does one thing at a time, on the same
  machine as the database. The measurement cannot tell a limit set by the lock
  from one set by that process or by the machine.
- Why one writer alone was slower for each change (4.2 ms) than each of two
  writers together (2.5 ms). This was the same in every workload and is not
  explained.
- Anything about a server. A laptop's storage and a database in Docker are not a
  hosted installation's, and no real MLS's pattern of changes is known to this
  project.
- What the lock timing changes. With one writer, 241 changes a second (224 to
  249) without it and 228 (227 to 231) with it. That is an estimate for one
  writer, not a correction for the rest: the record is written while the lock is
  held, which can lengthen the queue behind it under load.

To run it: `pnpm measure` on a machine doing nothing else. It takes about 45
minutes, works only in databases named `osmls_bench_*` on the server in
`DATABASE_URL`, and writes `bench/results/`. The checks run it small, to show
that it works and that its counts agree. They hold it to no speed.

Not included: any change to how listing changes are committed, how fast searches
and reports are, and a measurement on a server.

### Playing the busiest hour

A second tool plays the busiest hour of an MLS through the web server: members
searching, opening listings and saving changes, and outside systems reading the
feed, all at once. **No result from it is published here.** It has been run only
on a developer's machine, which says nothing about a server.

- **What it plays is assumed.** No MLS has published how many searches its
  members make in an hour. The rates are in `bench/load-plan.ts`, each with what
  it rests on: one subscriber in ten at work, 60 searches a minute for 1,000
  subscribers, two listings opened for each search, five outside systems
  reading the feed and each checking for changes every fifteen minutes, and so
  on. A real MLS's own
  figures should replace them.
- **Requests are sent at moments fixed beforehand,** whether or not earlier ones
  have been answered, and each is timed from its moment. A tool that waited for
  each answer would slow down with the installation, and the waiting it was
  there to find would not be counted. The results say how many requests were
  planned, sent late, never sent, answered, refused, failed, timed out and never
  answered, with the times.
- **Signing in and saving are done in real browser pages,** because they go
  through the application's own forms. The rest are plain requests.
- **It is only for invented data.** It signs in as members and changes the
  prices of their listings. The preparation refuses an installation with any
  member whose address does not end in `.example`.

To run it, against an installation of invented data that is already running:

1. `pnpm load:population`, with `DATABASE_URL` naming that installation's
   database. It writes `data/load/population.json`: the members at work, the
   listings to open and change, and the keys of feed readers, which it adds to
   the installation. The file holds those keys, and `data/` is not committed.
2. `LOAD_PASSWORD=… pnpm load --url https://… --minutes 60`, from any machine
   that can reach the installation. `LOAD_PASSWORD` is the password the invented
   members share. It needs the browser the checks use:
   `pnpm exec playwright install chromium`.

The player cannot see the server's processor, memory or disk. Give it a command
for each with `--probe`, and a command to run meanwhile, such as a backup, with
`--during`; the comment at the top of `bench/load.ts` has every option. Raise
the limit on open files first (`ulimit -n 10240`), on the server as well: each
request not yet answered holds a connection open. Results are written to
`data/load/results/`.
