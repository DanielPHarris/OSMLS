# Changing who runs OSMLS, and leaving it

An MLS should be able to replace whoever runs its OSMLS without replacing OSMLS, and to
leave OSMLS with everything it put in. This guide is for the MLS, for the operator taking
over, and for the operator handing over. It assumes an installation made by the
[installation guide](installation.md).

[Back to the README](../README.md)

**Before you rely on it.** OSMLS is [not production-ready](../README.md#status). The steps
here were followed once, by those who wrote them, between two installations on one
computer. Nobody outside the project has yet followed this guide, and it has not been
tried on a Linux server or with a real web address. See
[what has been tried](#what-has-been-tried).

- [What the MLS should hold, from the first day](#what-the-mls-should-hold-from-the-first-day)
- [Handing over with the outgoing operator's help](#handing-over-with-the-outgoing-operators-help)
- [Taking over without the outgoing operator's help](#taking-over-without-the-outgoing-operators-help)
- [Closing the former operator's ways in](#closing-the-former-operators-ways-in)
- [The first days](#the-first-days)
- [Leaving OSMLS altogether](#leaving-osmls-altogether)
- [What has been tried](#what-has-been-tried)

## What the MLS should hold, from the first day

Whoever runs OSMLS for an MLS holds everything the MLS has. The MLS controls its own
future only if it holds these itself, and not only through its operator:

| The MLS holds | Why | Without it |
| --- | --- | --- |
| **Its own copies of the backups,** taken regularly | A backup and OSMLS, which is free, bring back every record, photo and document with nobody's cooperation | Whatever the operator will give, when they will give it |
| **A copy of the settings file, `.env`** | It holds the installation's secret. A backup restored with it carries on exactly as before | The records come back and passwords still work, but every member's second step at sign-in has to be reset, and the list of people who asked for no more email is lost |
| **Its own web address** | Members' bookmarks, face or fingerprint sign-in, links in emails already sent and outside systems reading the feed all belong to the address | Everyone is given a new address, and face or fingerprint sign-in is set up again |
| **An administrator of its own** | Someone on the MLS's own staff who holds "Manage staff" can see and end what anyone else may do | Only the operator can say who the administrators are |
| **The accounts the installation depends on, in its own name:** where the server is, the email account it sends from, and the AI provider if one is used | They can then be given to another operator, or taken away from one | Each has to be made again |

- **Ask for the backups on a schedule, not on the day you need them.** The installation
  makes one a day and keeps 14 ([installation guide](installation.md#keep-it-safe)).
  Everything entered after the newest backup you hold is what you would lose.
- **The settings file changes rarely.** Ask for it again whenever it does.
- **Check a backup you are given.** The
  [check](installation.md#restore-a-backup) reads every file in it, changes nothing, and
  can be run on any computer with Docker.
- **Both hold everything in the MLS,** confidential details included, and a backup is not
  encrypted. Keep them as safe as the MLS itself.

## Handing over with the outgoing operator's help

Two ways, and the first is the better one where there is a choice: a server the new
operator made has nothing on it that the old one set up.

### Before the day

1. **Agree a quiet hour, and tell members.** OSMLS is out of use for part of it, and
   everyone signs in again afterwards.
2. **The outgoing operator gives the MLS and the new operator:** the newest backup, the
   settings file, and a list of what the installation depends on: where the server is,
   who manages the web address, the email account, the AI provider if one is used, and
   where copies of backups are kept.
3. **The new operator reads** the [installation guide](installation.md) and
   [operations](operations.md), and checks the backup they were given.
4. **The MLS makes sure it has an administrator of its own** who is not the outgoing
   operator, under **Members**.

### Moving to a new server

The order matters. The moment OSMLS starts, its scheduled work runs: it sends alerts
through whatever email account its settings name, and reports trouble to whatever address
is in `OPS_EMAIL`. And a restored backup holds whoever was signed in when it was made. So
the settings are put right and the sessions are ended **before** it is started.

1. **On the old server, the MLS's own administrator suspends the outgoing operator's
   member accounts,** under **Members**. From here the outgoing operator works on the
   server and needs no account. The last backup then already has them suspended.
2. **Stop people using it, then make the last backup** and copy it out. These are steps 2
   and 3 of [Upgrade](installation.md#upgrade):

   ```bash
   docker compose stop app scheduled
   docker compose exec backup pnpm backup
   mkdir -p ../osmls-backups
   docker compose cp backup:/data/backups/. ../osmls-backups
   ```

   Nothing can now be entered that the backup does not hold.
3. **On the new server, do steps 1 and 2 of [Install](installation.md#install),** starting
   from the settings file that was handed over. Before anything is started, go through
   it line by line:

   | Setting | Do |
   | --- | --- |
   | `BETTER_AUTH_SECRET` | **Keep it.** With any other, every member's second step stops working and the no-more-email list is lost |
   | `BETTER_AUTH_URL` | Keep it, if the web address is staying the same |
   | `OSMLS_DB_PASSWORD` | **Choose a new one.** The database on the new server is new, and a backup does not hold the old password |
   | `SMTP_URL`, `MAIL_FROM` | The email account the MLS will use from now on, with a password the outgoing operator has not seen. Or put `#` before both, and turn email on later |
   | `AI_API_KEY` | A new key from the AI provider, or `#` before it and `AI_PROVIDER` |
   | `OPS_EMAIL` | An address of your own, so that trouble is reported to you |

4. **Restore the backup: steps 1 to 4 of
   [Restore a backup](installation.md#restore-a-backup), and stop there.** Do not start it
   yet.
5. **End every session the backup holds.** The command needs only the database, so it
   works before OSMLS is started, and it says how many sessions it ended
   ([operations](operations.md#signing-everyone-out)):

   ```bash
   docker compose run --rm app pnpm sessions:end --yes
   ```

   Everyone signs in again. It changes nothing else: see
   [closing the former operator's ways in](#closing-the-former-operators-ways-in).
6. **Now start it,** which is step 5 of Restore a backup:

   ```bash
   docker compose up -d --build
   ```

7. **Sign in on the server itself, before anyone else can reach it.** OSMLS answers only
   on the computer it runs on until a web server in front of it passes visitors on, so at
   this moment nobody outside can get in. From your own computer, open a way through to it
   and leave that window open:

   ```bash
   ssh -L 3000:127.0.0.1:3000 you@the-new-server
   ```

   Then open `http://localhost:3000` in your browser and sign in as the MLS's own
   administrator, with a password: face or fingerprint sign-in belongs to the web address
   and does not work here. Do steps 2 and 3 of [closing the former operator's ways
   in](#closing-the-former-operators-ways-in): suspend any of the former operator's
   accounts that are not suspended yet, read down the staff, and look at who may read the
   feed. Open a listing and see its photos, and look at **Administration**, then
   **Operations**.
8. **Only then point the web address at the new server,** where the MLS manages its domain
   name, and set up HTTPS as [the installation guide](installation.md#let-other-people-in)
   describes. Ask for a password link to your own address, to see that email works, and
   tell members it is back.
9. **Leave the old server stopped and untouched** until the new one has been in use for a
   few days. It is the way back.

Then finish [closing the former operator's ways in](#closing-the-former-operators-ways-in).

### The same server, a new operator

OSMLS itself is the same installation. Who can sign in to the server, and to the account
it is rented under, is outside OSMLS and is the new operator's to know how to change. A
server has more ways in than its owner may remember, which is why moving is the better
way. Inside OSMLS, in this order:

1. **The MLS's own administrator suspends the outgoing operator's member accounts,** under
   **Members**. Then **stop it,** so that nothing runs while the settings are changed:

   ```bash
   docker compose stop app scheduled
   ```

2. **End every session:**

   ```bash
   docker compose run --rm app pnpm sessions:end --yes
   ```

3. **Change the database password.** Here the database is kept, and so is its password
   until it is changed in the database itself. Make a new secret as the
   [installation guide](installation.md#install) does. Then open the database's own
   prompt:

   ```bash
   docker compose exec db psql -U osmls
   ```

   At `osmls=#` type `\password osmls`. It asks for the new secret twice and shows
   neither, so the secret is never part of a command. Type `\q` to leave.

   Then put the same secret in `.env`, as `OSMLS_DB_PASSWORD`. If the two differ, OSMLS
   cannot reach its database, and says `password authentication failed` in its log: make
   them the same.
4. **In `.env`,** change `SMTP_URL`, `AI_API_KEY` and `OPS_EMAIL` as in the table above.
   Keep `BETTER_AUTH_SECRET`.
5. **Start it:** `docker compose up -d`.

Then go to [closing the former operator's ways in](#closing-the-former-operators-ways-in).

## Taking over without the outgoing operator's help

For an MLS whose operator will not help, cannot be found, or has lost the server. What
can be done depends on what the MLS holds.

### With a backup and the settings file

This is [the move above](#moving-to-a-new-server), begun at its step 3, with the MLS's
own copies in place of what the outgoing operator would have handed over. Every step
from there applies, and the order matters more here: the former operator has the same
backup, and their accounts are in it, not suspended.

- **What is lost is everything entered after that backup was made.** Nothing can bring it
  back without the old server.
- **If the MLS manages its own web address,** point it at the new server and members
  carry on at the address they know.
- **If it does not,** choose a new address and put it in `BETTER_AUTH_URL` before the
  first start. Members are told the new address and sign in with their passwords. Face or
  fingerprint sign-in does not come across: each member turns it on again. Links in
  emails already sent no longer work, and each outside system reading the feed has to be
  given the new address.
- **The former operator's own accounts come back as they were, not suspended,** and OSMLS
  suspends an account only through its pages. That is what step 7 is for: the MLS's
  administrator signs in on the server itself and suspends them before the web address
  leads there, so there is no time when their password would still sign them in.

### With a backup and no settings file

The records, photos and documents still come back, and passwords still work. Two things
do not, because both depended on the secret in the lost file:

- **Nobody's second step at sign-in works.** A member who had one gives the right
  password and then has a code refused. Get one administrator in from the server:

  ```bash
  docker compose exec app pnpm admin:restore --email pat@example.org
  ```

  It prints a link with which they choose a new password, and it removes their old second
  step ([operations](operations.md#restoring-an-administrator)). That administrator then
  resets the second step of each member who had one, on the member's page
  ([administration guide](administration.md#two-step-sign-in)), confirming each time who
  they are dealing with.
- **The list of people who asked for no more email is lost.** It was kept in a form only
  that secret could read. OSMLS can no longer tell who is on it, so someone who had
  asked not to be emailed can be sent a client's link again. The MLS should decide what
  to tell its members before they send any.

Install with a new secret, made as the [installation guide](installation.md#install)
describes, and keep a copy of the new settings file this time. The rest is
[the move above](#moving-to-a-new-server) from its step 3.

### With no backup

Nothing of the MLS can be brought back by OSMLS. This is why the backups are the first
thing to hold.

## Closing the former operator's ways in

After any handover, whether or not it was friendly. **None of this can be made
complete.** An operator could see and do everything. These steps close the ways in that
OSMLS knows of. They cannot show that there is no other, and they cannot reach what the
former operator kept.

1. **End every session,** if it has not been done: the command in step 5 of
   [moving to a new server](#moving-to-a-new-server). It signs everyone out. It takes
   away nobody's password, face or fingerprint sign-in or second step: the steps below do
   that, one account at a time.
2. **Suspend the former operator's own accounts,** under **Members**, if it was not done
   before the last backup. Then read down the list of MLS staff and what each may do, and
   suspend any you do not recognise.
3. **Look at who may read the feed,** under **Administration**
   ([data exchange](data-exchange.md)). Revoke any outside system the former operator set
   up for itself. The key of each of the others was shown once, to whoever made it: if
   that was the former operator, give that system a new key and revoke the old one.
4. **Every administrator, and everyone on MLS staff, chooses a new password and sets up
   their second step again** ([your account](agent-workflows.md#your-account)). Ask
   members who hold a position in a brokerage to do the same.
5. **An account you believe they got into:** lock it down
   ([administration guide](administration.md#sign-ins-and-account-security)).
6. **Change what the installation signs in to elsewhere,** if it was not done in the
   settings file before starting: the email account's password, the AI provider's key,
   and who can reach wherever copies of backups are kept.
7. **Ask the former operator, in writing, to delete every copy they hold** of the
   backups and the settings file.

**What this cannot do.**

- **A backup they hold has everything that was in the MLS when it was made,** and cannot
  be recalled. It includes each member's password in a form that cannot be read back,
  only guessed at one try after another, which a long password resists. It also includes
  what each member's authenticator app was set up with, which is why step 4 has those
  with the most access set theirs up again.
- **OSMLS has no single switch that makes every member choose a new password.** Ask them
  to, and say why.
- **The installation's secret stays as it was,** and the former operator knew it.
  Changing it would do what losing it does: end everyone's second step and lose the
  no-more-email list. It is of use only together with the database or a copy of it, which
  is what steps 1 and 7 are about.
- **On the same server, OSMLS cannot see who else can sign in to the server.** Anyone who
  can, can read the database and the settings file, whatever is done above.
- **If the former operator still has the old server and the MLS does not manage the web
  address,** they can leave the old installation running at the old address. Members
  have to be told where the MLS now is.

## The first days

What the new operator should be able to do from the guides alone. If any of these is not
so, the handover is not finished.

| When | Do | From |
| --- | --- | --- |
| The first day | Have a member enter a listing with a photo, from a desk and from a phone | [Agent workflows](agent-workflows.md) |
| The next morning | See that a backup was made overnight, and copy it off the server | [Keep it safe](installation.md#keep-it-safe), and **Administration**, then **Operations** |
| The first week | Set `OPS_EMAIL` to an address of your own, so that an overdue backup is reported to you and not to the former operator | [Monitoring](operations.md#monitoring) |
| The first week | Rehearse going back from a failed upgrade, on a copy and not on the MLS's installation | [Go back to the version before](installation.md#go-back-to-the-version-before) |
| The first month | Restore the newest backup on another computer, and sign in to it | [Restore a backup](installation.md#restore-a-backup) |

## Leaving OSMLS altogether

An MLS that stops using OSMLS takes everything it put in, as files other software can
read: see [the full export](data-exchange.md#taking-everything-out-the-full-export). The
command is the operator's to run.

- **Check what you are given.** The export says how, with or without OSMLS, and prints a
  hash to be sent to you apart from the export itself.
- **If the operator will not run it,** restore one of your own backups on a computer of
  your own, as [above](#with-a-backup-and-the-settings-file), and run the export there.
  The settings file is not needed for this: every record comes out without it.
- **An export leaves out what only opened the old installation,** passwords among them.
  Members choose a new password wherever their records go next.

## What has been tried

On 2027-01-01, by those who wrote this, on one Mac with Docker Desktop, two installations
were made side by side as the installation guide makes them, an old one and a new one,
and this guide was followed from one to the other with its own commands:

- **The move.** The outgoing operator's account was suspended through the pages, the old
  installation stopped, and its last backup made and copied out. On the new one the secret
  was kept and a new database password chosen; the backup was checked and restored without
  starting; every session was ended, 183 of them; and only then was it started. A browser
  still holding a session from the old installation was sent to sign in again. The
  administrator signed in, the suspended account was still suspended, a listing's seven
  photos loaded, and Operations showed nothing wrong.
- **Signing in on the server itself.** With the settings naming an `https://` address that
  led nowhere, the administrator signed in at `http://localhost` and reached Members. This
  was in one browser, built on Chromium, and without the `ssh` command, which only carries
  the same request.
- **The same server.** Stopped; every session ended; the database password changed at the
  database's own prompt and in the settings file; started again, and it reached its
  database.
- **The settings file lost.** Under a new secret, `pnpm admin:restore` gave a link; the
  administrator chose a new password with it on the page and signed in; and a member's
  second step, which the new secret had made useless, was reset from the member's page.
- **Leaving.** The full export was made and checked with the commands in the
  [data exchange guide](data-exchange.md#taking-everything-out-the-full-export), inside
  Docker, and checked again outside it.

Before that, on 2026-12-31, the same data was restored outside Docker under the settings
it was made with, under a new secret, and with the old secret later taken away, by calling
the application's own functions: what this guide says comes back, and what does not, is
what was seen then.

**Not yet tried:** any of it by someone who did not write it; any of it on a Linux
server, or with a real web address, certificate and web server in front; the `ssh` command
in step 7, and signing in that way in other browsers; email; and a move to a new web
address. If you do any of these, please
[say how it went](https://github.com/DanielPHarris/OSMLS/issues).

OSMLS does not decide who owns the server, the web address or the accounts, nor what an
MLS and its operator owe each other when they part. Those belong in their agreement.
