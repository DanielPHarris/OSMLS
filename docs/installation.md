# Installing OSMLS

How to set up an OSMLS of your own, empty and ready for your offices and agents; how to
upgrade it; and how to go back if something goes wrong. It assumes you have not seen
OSMLS before, and that you can open a terminal and copy commands into it.

[Back to the README](../README.md)

**Before you rely on it.** OSMLS is [not production-ready](../README.md#status). It has
had no independent security review and no real MLS has run on it. Use this guide to
evaluate it with people who know that.

Only want to look around? The [demonstration](../README.md#try-it) comes with invented
people and listings, and needs none of this.

- [What you need](#what-you-need)
- [Install](#install)
- [Let other people in](#let-other-people-in)
- [Set up your MLS](#set-up-your-mls)
- [Keep it safe](#keep-it-safe)
- [Upgrade](#upgrade)
- [Go back to the version before](#go-back-to-the-version-before)
- [Restore a backup](#restore-a-backup)
- [When something goes wrong](#when-something-goes-wrong)
- [What has been tried](#what-has-been-tried)
- [If you ran OSMLS before this guide existed](#if-you-ran-osmls-before-this-guide-existed)

## What you need

| | To try it on your own computer | For other people to use it |
| --- | --- | --- |
| A computer | A Mac or Linux computer with 4 GB of memory free and 10 GB of disk | A Linux server with the same, always on |
| [Docker](https://docs.docker.com/get-docker/), up to date (tried with Docker 28.2 and Docker Compose 2.37) | Yes | Yes |
| [Git](https://git-scm.com/downloads) | Yes | Yes |
| A web address, such as `mls.example.org`, that leads to the server | No | Yes |
| An email account OSMLS can send from (SMTP) | No | Recommended |

Nothing else has to be installed. OSMLS brings its own database, and every command
below that begins with `pnpm` runs inside Docker.

Check that both are there. Each should print a version and not an error:

```bash
docker compose version
git --version
```

## Install

### 1. Get OSMLS

```bash
git clone https://github.com/DanielPHarris/OSMLS.git
cd OSMLS
```

Run every command after this from inside the `OSMLS` folder.

### 2. Fill in the settings

```bash
cp installation.env.example .env
```

Make two secrets by running this twice. Each time it prints 64 letters and numbers:

```bash
openssl rand -hex 32
```

Open the file `.env` in a text editor. Its name begins with a dot, so some file windows
hide it; `nano .env` opens it in the terminal. Fill in the three lines at the top, with
nothing before or after each value:

| Setting | What to put |
| --- | --- |
| `BETTER_AUTH_URL` | The address people will type. To try it on this computer: `http://localhost:3000`. For other people: `https://` and your web address, such as `https://mls.example.org` |
| `BETTER_AUTH_SECRET` | The first secret |
| `OSMLS_DB_PASSWORD` | The second secret |

Keep a copy of `.env` somewhere private that is not this computer. It is not in the
backups, and you need it to restore one.

**Do not change `BETTER_AUTH_SECRET` once people are using OSMLS.** It signs everyone out,
and every member who has set up two-step sign-in would have to have it reset by MLS staff:
their authenticators' secrets are kept encrypted with it.

**Choose the address in `BETTER_AUTH_URL` to last.** Face or fingerprint sign-in belongs to
that address. If it changes, nobody is locked out: members sign in with their passwords
and turn it on again. It is offered only over `https://`, or on this computer at
`http://localhost`.

### 3. Start it

```bash
docker compose up -d --build
```

The first time, this downloads and builds everything: about two minutes on a fast laptop,
and longer on a small server. It
is finished when you have your prompt back. Then:

```bash
docker compose ps
```

Four services should be listed, `app`, `backup`, `db` and `scheduled`, all `Up`, with `app`
and `db` also saying `(healthy)`. If not, see
[When something goes wrong](#when-something-goes-wrong).

### 4. Make the first administrator

Use your own name and email address:

```bash
docker compose exec app pnpm admin:create --first Pat --last Lee --email pat@example.org
```

It prints a link. **If other people will use this installation, do the next section before
opening it,** since the link begins with your web address. Then open the link, choose a
password, and sign in.

You should see **There are no listings yet** and an **Administration** menu. That is a
working, empty MLS.

The link works once, for 24 hours. The command works only while there are no members, so if
you lose the link, use the [command for getting back in](#when-something-goes-wrong).

## Let other people in

OSMLS answers only on the computer it runs on. For anyone else to reach it, a web server
in front of it has to pass visitors on, and has to do so over HTTPS, because people send
their passwords through it.

[Caddy](https://caddyserver.com/docs/install) does both and gets the certificate by
itself. If you already run another web server, use that instead.

1. Make your web address lead to the server, where you manage your domain name. Let
   visitors reach ports 80 and 443, and nothing else, through the server's firewall.
2. Install Caddy on the server.
3. Put this in its settings file, `/etc/caddy/Caddyfile`, with your own address:

   ```
   mls.example.org {
       reverse_proxy 127.0.0.1:3000
   }
   ```

4. Reload it with `sudo systemctl reload caddy`.

Open your address in a browser. You should see the sign-in page, and a padlock or
"secure" beside the address. If you change `BETTER_AUTH_URL` later, run
`docker compose up -d` afterwards.

**Email.** Without it, OSMLS works, but staff pass password links on by hand, "Forgot
password?" sends people to staff, and no alerts go out. To turn it on, take the `#` from
the start of `SMTP_URL` and `MAIL_FROM` in `.env`, put in what your email provider gives
you, and run `docker compose up -d`. If the password in `SMTP_URL` has characters such as
`@`, `:`, `/` or `#`, [write them as codes](https://developer.mozilla.org/docs/Glossary/Percent-encoding):
`@` is `%40`. To check it, sign out, choose **Forgot password?** and ask for a link to your
own address.

### AI reading of remarks (optional)

OSMLS reminds agents about fair housing wording with rules of its own, and needs no
outside service to do it. An MLS that wants a better reader can connect an AI provider
it has its own account with. Read
[what that sends and what it costs](administration.md#ai-reading-optional) first.

To set it up, take the `#` from the start of `AI_PROVIDER` and `AI_API_KEY` in `.env`,
put in `openai` or `anthropic` and the key that provider gave you, and run
`docker compose up -d`. Give the key no more access than it needs, and set a spending
limit on the provider's side as well. Nothing is sent until staff choose AI reading at
**Fair housing** in the administration menu. To stop, put the `#` back and run
`docker compose up -d` again: the built-in rules take over at once.

## Set up your MLS

In this order, all under **Administration**:

1. **Settings.** Set the time zone before the first listing is entered. Days on market are
   counted in it.
2. **Offices.** Add each office, and which main office it is a branch of, if any.
3. **Members.** Add each agent to an office, and each member of staff. Each is sent a link to
   choose their own password or, with email off, you are given it to pass on.
   A new member of staff can administer nothing until you give them capabilities on their
   page. Give at least one other person **Manage staff**, so that you are not the only one
   who can let people back in.
4. **Sign-in security.** Set up two-step sign-in for yourself, from your name at the top of
   the page, and have the other staff do the same. Then require it of MLS staff here. It is
   asked of nobody until you do. The [administration guide](administration.md#two-step-sign-in)
   says what to do when someone loses their phone.

Agents can then sign in and choose **New listing**. The
[administration guide](administration.md) covers the rest, and
[importing listings](data-exchange.md) is there if you have some in a file.

The map opens on the whole United States. To open it on your area, set `MAP_DEFAULT_VIEW` in
`.env` and run `docker compose up -d`.

## Keep it safe

**Keep the server's clock right.** The codes for two-step sign-in depend on the time. A
server about a minute out, or more, refuses them: a code is accepted for the half minute it
is shown and the half minute either side. Most systems keep time by
themselves; `date -u` shows what yours thinks it is.

**Once your address is `https://`, browsers are told to keep to it for a year.** Someone
who has visited will not be let back over plain `http://` at that address, so do not turn
HTTPS off afterwards.

OSMLS backs up the database, photos and documents together when it starts and once a day, and
keeps the last 14. **They stay on the same computer.** If its disk is lost, they are lost with
it, so copy them somewhere else regularly:

```bash
mkdir -p ../osmls-backups
docker compose cp backup:/data/backups/. ../osmls-backups
```

That puts them in a folder beside `OSMLS`, never inside it. Then move them to another
computer or a storage service. They hold everything in your MLS, private details included,
and are not encrypted: keep them as safe as the MLS itself.

A backup is of use only with your `.env`. Keep a copy of that too, separately.

If you run OSMLS for an MLS that is not your own, the MLS should hold both itself: see
[what the MLS should hold](handoff.md#what-the-mls-should-hold-from-the-first-day).

**Administration**, then **Operations**, shows when the last backup succeeded. Set
`OPS_EMAIL` in `.env` to be emailed when one is overdue. What each backup holds, and what
OSMLS cannot warn you of, is in [operations](operations.md).

## Upgrade

Nobody can use OSMLS while this is done, which takes a few minutes. Choose a quiet time and
tell people first. From the `OSMLS` folder:

**1. Write down the version you have now.** You need it if you go back.

```bash
git rev-parse --short HEAD
```

**2. Stop people using it.** From here until step 5 they see an error page. Doing this
first means the backup you are about to make holds everything anyone has entered.

```bash
docker compose stop app scheduled
```

**3. Make a backup, copy it out, and check the copy.** The first command ends by naming the
backup it made. Put that name at the end of the last command.

```bash
docker compose exec backup pnpm backup
mkdir -p ../osmls-backups
docker compose cp backup:/data/backups/. ../osmls-backups
docker compose run --rm --no-deps -v "$PWD/../osmls-backups:/from:ro" app pnpm backup:check /from/backup-20261217T220000Z-ab12cd
```

Go on only if it says `This backup is whole and this version can restore it`.

**4. Get the new version and start it.**

```bash
git pull
docker compose up -d --build
```

The database is brought up to date by itself as it starts. Your members, listings, files
and settings stay where they are.

If you are coming from a version before two-step sign-in: nothing is asked of anyone until
you choose to. One thing does change by itself. A password must now be at least 15
characters and not a commonly used one, so a member whose password is shorter is taken,
at their next sign-in, to choose a new one before anything else opens. Nobody is locked
out. It is worth telling people before you upgrade.

If you are coming from a version before face or fingerprint sign-in: nothing changes for
anyone until they tick the new box on the sign-in page.

**5. Check it yourself, at once, before telling anyone it is back.** `docker compose ps`
should again show four services, with `app` and `db` `(healthy)`. Sign in, open a listing
you know with its photos, and look at **Administration**, then **Operations**.

If `app` is not healthy after a few minutes, or something is wrong, go back now. From the
moment it starts, people can sign in and enter things, and **going back to the backup loses
whatever was entered after it was made.** The sooner you decide, the less that is.

## Go back to the version before

Which way depends on whether the new version changed the database before it stopped. It
changes the database first and starts second, so it can have done one and not the other.

**1. Count the changes the database has had:**

```bash
docker compose up -d db
docker compose exec db psql -U osmls -Atc 'select count(*) from drizzle.__drizzle_migrations'
```

**2. Stop OSMLS, return to the version you wrote down,** here `abc1234`, **and count the
changes that version knows:**

```bash
docker compose down
git checkout abc1234
ls drizzle/*.sql | wc -l
```

**3. Compare the two numbers.**

- **The same:** the database was not changed. Start the older version, and you are done:

  ```bash
  docker compose up -d --build
  ```

- **The database has more:** it has moved on, and the older version cannot use it. Return
  to the backup you made in step 3 of the upgrade, by following
  [Restore a backup](#restore-a-backup).

  **This loses everything entered after that backup was made.** If the new version never
  started, that is nothing, since nobody could use OSMLS in between. If it started and
  people used it before the problem was found, their work since then is lost. Tell them, and
  first note what you can of it from the screens, if they still open.

When you are ready to upgrade again, run `git checkout main` before `git pull`.

## Restore a backup

For going back, for a new server, or after losing a disk.

A backup is restored only into an empty OSMLS, so nothing is ever overwritten by mistake.
That means any data already on this computer is deleted first, and **whatever was entered
after the backup was made is lost.** **Check the backup before
deleting anything,** as step 2 does. If you can, restore on a different computer and leave
this one as it is until the other works.

On a new server, first do steps 1 and 2 of [Install](#install), using the `.env` you kept
and not new secrets.

**1. Find the backup.** Each is a folder named with the date and time (in UTC) it was made:

```bash
ls ../osmls-backups
```

**2. Check it,** with the name of your backup at the end. This reads every file in the
backup and changes nothing.

```bash
docker compose build
docker compose run --rm --no-deps -v "$PWD/../osmls-backups:/from:ro" app pnpm backup:check /from/backup-20261217T220000Z-ab12cd
```

Go on only if it says `This backup is whole and this version can restore it`. If it says
`Do not rely on this backup`, stop here: nothing has been deleted. Try another backup, or
another copy of this one.

**3. Only if this computer already has data: delete it.** There is no undo.

```bash
docker compose down
docker volume rm osmls-installation_database osmls-installation_files
```

**4. Restore it,** with the same name at the end:

```bash
docker compose run --rm -v "$PWD/../osmls-backups:/from:ro" app pnpm restore /from/backup-20261217T220000Z-ab12cd
```

It should say `Restored the backup of`, with how many files and records. It also says to run
`pnpm db:migrate`; the next step does that for you.

**5. Start it.**

```bash
docker compose up -d --build
```

Sign in with the password you had when the backup was made.

## When something goes wrong

To see what OSMLS itself says:

```bash
docker compose logs app --tail 50
```

| What you see | What to do |
| --- | --- |
| `Copy installation.env.example to .env and set…` | `.env` is missing, has an empty value, or you are not in the `OSMLS` folder |
| `Cannot connect to the Docker daemon` | Docker is not running. Open Docker Desktop, or run `sudo systemctl start docker` |
| `permission denied` from Docker on Linux | Follow Docker's [steps after installing on Linux](https://docs.docker.com/engine/install/linux-postinstall/) |
| `port is already allocated` or `address already in use` | Something else uses port 3000. Take the `#` from `OSMLS_PORT` in `.env` and choose another, such as `3300`. Use it in the web server's settings too, and in `BETTER_AUTH_URL` if that is a `localhost` address |
| `OSMLS did not start`, about `BETTER_AUTH_SECRET` | Put a secret of your own in `.env`, then `docker compose up -d` |
| `password authentication failed for user "osmls"` in the log | `OSMLS_DB_PASSWORD` was changed after the first start. Put the first one back |
| The build stops with `Killed` or `exit code 137` | Too little memory. Building fails with 1 GB and works with 2 GB. Give Docker 4 GB: in Docker Desktop, that is in its settings, under Resources |
| You sign in, and are soon asked to sign in again | The address you typed is not the one in `BETTER_AUTH_URL`. Use exactly that one, `https` included |
| An administrator cannot sign in | Another administrator can send them a link, under **Members**. Otherwise run the command below |
| After an upgrade, `dependency failed to start`, or `app` is `Restarting` or `unhealthy` | The new version could not start. The log above says why. [Go back](#go-back-to-the-version-before) |
| The map is blank | The browser cannot reach the map service. Search and the list still work. `MAP_STYLE_URL` can name another |

**To let an administrator back in:**

```bash
docker compose exec app pnpm admin:restore --email pat@example.org
```

It prints a new link. Their old password stops working as soon as you run it
([details](operations.md#restoring-an-administrator)).

**To stop OSMLS** without losing anything, run `docker compose down`. `docker compose up -d`
starts it again. **Never add `-v` to `docker compose down`:** that deletes your database,
your files and the backups.

Still stuck? [Open an issue](https://github.com/DanielPHarris/OSMLS/issues) with the
command you ran and what it printed. Take out addresses, names, links and anything from
`.env` first.

## What has been tried

On 2026-12-17 this guide was followed on one Mac, with Docker Desktop, in empty folders, by
those who wrote it: installing, setting up an office and an agent, HTTPS through Caddy with a
certificate made for the test, email to a test mailbox, and the rows above about settings,
secrets, ports and memory. An older version holding members, listings, photos, a document and
changed settings was upgraded, and every record and file was compared before and after. So
were going back from an upgrade that changed nothing, from one that changed the database and
then could not start, and from a finished one; a damaged backup; and the move described below.

**Not yet tried:** a Linux server, a real web address and certificate, and anyone
following this who did not write it. If you do, please
[say how it went](https://github.com/DanielPHarris/OSMLS/issues).

## If you ran OSMLS before this guide existed

Earlier versions of `docker-compose.yml` started the demonstration. That file is now
`docker-compose.demo.yml`, and works as it did, with the same data:

```bash
docker compose -f docker-compose.demo.yml up -d --build
```

If you put members and listings of your own in it, move them to an installation as this
guide makes one:

1. Make a backup with the demonstration's file. It is written to `data/backups`:

   ```bash
   docker compose -f docker-compose.demo.yml run --rm backup pnpm backup
   ```

2. Stop it: `docker compose -f docker-compose.demo.yml down`
3. Copy `data/backups` to a folder named `osmls-backups` beside `OSMLS`.
4. Do steps 1 and 2 of [Install](#install), then
   [Restore a backup](#restore-a-backup), leaving out its step 3.

The demonstration's accounts come too, with a password anyone can read. Suspend them, under
**Members**, before letting anyone else in.
