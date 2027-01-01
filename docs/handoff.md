# Changing who runs OSMLS, and leaving it

An MLS should be able to replace whoever runs its OSMLS without replacing OSMLS, and to
leave OSMLS with everything it put in. This guide is for the MLS, for the operator taking
over, and for the operator handing over. It assumes an installation made by the
[installation guide](installation.md).

[Back to the README](../README.md)

**Before you rely on it.** OSMLS is [not production-ready](../README.md#status). The steps
here are built on commands the installation guide has had tried, and on two things tried
by hand on a copy: restoring a backup with and without the settings it was made under,
and shutting out sessions that a backup holds. Nobody outside the project has yet followed
this guide, and it has not been tried on a Linux server. See
[what has been tried](#what-has-been-tried).

- [What the MLS should hold, from the first day](#what-the-mls-should-hold-from-the-first-day)
- [Handing over with the outgoing operator's help](#handing-over-with-the-outgoing-operators-help)
- [Taking over without the outgoing operator's help](#taking-over-without-the-outgoing-operators-help)
- [Shutting the former operator out](#shutting-the-former-operator-out)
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

1. **On the old server, stop people using it, then make the last backup** and copy it
   out. These are steps 2 and 3 of [Upgrade](installation.md#upgrade):

   ```bash
   docker compose stop app scheduled
   docker compose exec backup pnpm backup
   mkdir -p ../osmls-backups
   docker compose cp backup:/data/backups/. ../osmls-backups
   ```

   Nothing can now be entered that the backup does not hold.
2. **On the new server,** do steps 1 and 2 of [Install](installation.md#install) with
   the settings file that was handed over, and not new secrets. Then
   [restore the backup](installation.md#restore-a-backup).
3. **Before anyone is let in, end every session the backup holds.** A backup is of the
   whole database, and that includes who was signed in when it was made:

   ```bash
   docker compose exec db psql -U osmls -c 'delete from session'
   ```

   Everyone signs in again. Nothing else is changed.
4. **Point the web address at the new server,** where the MLS manages its domain name,
   and set up HTTPS as [the installation guide](installation.md#let-other-people-in)
   describes.
5. **Check it yourself before telling anyone.** Sign in as an administrator. Open a
   listing and see its photos. Look at **Administration**, then **Operations**. Ask for a
   password link to your own address, to see that email works.
6. **Leave the old server stopped and untouched** until the new one has been in use for a
   few days. It is the way back.

Then go to [shutting the former operator out](#shutting-the-former-operator-out).

### The same server, a new operator

OSMLS itself needs nothing done: it is the same installation. What changes hands is
outside it, and is the new operator's to know how to change: who can sign in to the
server and to the account it is rented under, and the keys they sign in with. A server
has more ways in than its owner may remember, which is why moving is the better way.

End every session all the same, with the command in step 3 above, and go on to
[shutting the former operator out](#shutting-the-former-operator-out).

## Taking over without the outgoing operator's help

For an MLS whose operator will not help, cannot be found, or has lost the server. What
can be done depends on what the MLS holds.

### With a backup and the settings file

This is the move above, begun at step 2, with the MLS's own copies in place of what the
outgoing operator would have handed over.

- **What is lost is everything entered after that backup was made.** Nothing can bring it
  back without the old server.
- **If the MLS manages its own web address,** point it at the new server and members
  carry on at the address they know.
- **If it does not,** choose a new address and put it in `BETTER_AUTH_URL` before the
  first start. Members are told the new address and sign in with their passwords. Face or
  fingerprint sign-in does not come across: each member turns it on again. Links in
  emails already sent no longer work, and each outside system reading the feed has to be
  given the new address.
- **End every session before anyone is let in,** as in step 3 above. Here it matters
  most: the former operator has the same backup.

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
describes, and keep a copy of the new settings file this time.

### With no backup

Nothing of the MLS can be brought back by OSMLS. This is why the backups are the first
thing to hold.

## Shutting the former operator out

After any handover, whether or not it was friendly. An operator could see and do
everything, and still holds whatever they kept.

1. **End every session,** if it has not been done: the command in step 3 of
   [moving to a new server](#moving-to-a-new-server).
2. **Suspend the former operator's own accounts,** under **Members**. Then read down the
   list of MLS staff and what each may do, and suspend any you do not recognise.
3. **Look at who may read the feed,** under **Administration**, and revoke any outside
   system the former operator set up for itself
   ([data exchange](data-exchange.md)).
4. **Every administrator, and everyone on MLS staff, chooses a new password and sets up
   their second step again** ([your account](agent-workflows.md#your-account)). Ask
   members who hold a position in a brokerage to do the same.
5. **Change what the installation signs in to elsewhere:** a new password for the email
   account and a new key at the AI provider, each put in `.env`, followed by
   `docker compose up -d`. Change who can reach wherever copies of backups are kept.
6. **Ask the former operator, in writing, to delete every copy they hold** of the
   backups and the settings file.

**What this does not do.** It shuts the former operator out of the installation. It
cannot reach what they kept:

- **A backup they hold has everything that was in the MLS when it was made,** and cannot
  be recalled. It includes each member's password in a form that cannot be read back,
  only guessed at one try after another, which a long password resists. It also includes
  what each member's authenticator app was set up with, which is why step 4 has those
  with the most access set theirs up again.
- **OSMLS has no single switch that makes every member choose a new password.** Ask them
  to, and say why.
- **The installation's secret stays as it was.** Changing it would do what losing it
  does: end everyone's second step and lose the no-more-email list. It is of use only
  with the database or a copy of it, which is what steps 1 and 6 are about.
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

On 2026-12-31 and 2027-01-01, by those who wrote this, on a copy of an installation's
data on one Mac, outside Docker, and by calling the application's own commands and
functions and not by using its pages:

- A backup was restored into an empty database and folder and used, under the settings
  it was made with, under a new secret, and with the secret lost. What this guide says
  comes back and what does not is what was seen.
- Every session was ended with the statement given here, and a session the backup held
  was then refused.
- An administrator whose second step had stopped working under a new secret was let back
  in with `pnpm admin:restore`, chose a new password with its link, and signed in.

**Not yet tried:** any of it by someone who did not write it; any of it on a Linux server
or inside the Docker installation, including the two commands above that begin
`docker compose exec`; resetting each member's second step after the secret is lost; and
a move to a new web address. If you do any of these, please
[say how it went](https://github.com/DanielPHarris/OSMLS/issues).

OSMLS does not decide who owns the server, the web address or the accounts, nor what an
MLS and its operator owe each other when they part. Those belong in their agreement.
