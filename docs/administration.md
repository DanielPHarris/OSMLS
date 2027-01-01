# Administration

What MLS staff do in OSMLS: manage members and offices, hold separate permissions, set how market time is counted, and review compliance flags.

[Back to the README](../README.md)

## Member administration and access suspension

MLS staff can add a member, change
a member's details and role, and suspend or reinstate a member's access, at
**Administration**, then **Members**. Offices and brokerages, and staff permissions, are described below.

- **Three kinds of member.** An **agent** enters and services listings. **Brokerage
  staff** work for a brokerage and are not agents: they belong to an office, sign in,
  see what any member sees, and cannot enter or change a listing. **MLS staff** run
  the MLS and belong to no office.
- **Who may.** Staff who hold "Manage members", for agents and brokerage staff, and
  for changing a member between those two; staff accounts, and making anyone MLS
  staff or MLS staff anything else, take
  "Manage staff" (see staff permissions below). For anyone else these pages and
  actions answer "not found".
- **Adding a member.** Name, email, member ID, role, phone, and for an agent or
  brokerage staff an office. The member record and the sign-in identity are made together or not at
  all. There is still no public sign-up.
- **Passwords.** Staff never choose or see one. A new member is emailed a link to
  set their own: it works once, for 24 hours, and only a hash of it is stored.
  Staff can have a new link sent; it is always a new link and ends the earlier
  one. Using a link ends the member's other sessions. With email off, the link is
  shown once to the staff member to pass on.
- **What a password must be.** At least 15 characters and at most 128, each
  character counted once. It may not be one that is commonly used or has appeared in
  a data breach, nor the member's own name or email address. Nothing is asked about
  capitals, digits or symbols, and nobody is made to change one on a schedule.
  - The list of refused passwords ships with OSMLS: nothing a member types is sent
    anywhere to be checked. It holds about 141,000 long passwords from a public
    collection made in 2015, so it knows nothing chosen since. It is a floor, and is
    replaced with a release ([scripts/build-password-list.ts](../scripts/build-password-list.ts)
    says how).
  - A password accepted under older rules still signs its owner in, as far as the
    page where they choose another. Nothing else opens until they have. Nobody is
    locked out by an upgrade.
- **"Forgot password?"** On the sign-in page, a member asks for a link to be emailed
  to the address they sign in with.
  - The answer is the same for any address, and is given before anything is looked
    up, so it does not reveal who has an account.
  - A member can be sent three in an hour (`FORGOTTEN_LINKS_PER_HOUR`), however many
    are asked for. Links that staff send are not counted.
  - A suspended member is sent nothing, and no link reinstates anyone.
  - Asking ends any earlier link, including one staff sent. It does not change the
    password or sign anyone out: using the link does.
  - Each link made is on the member's record as "Password Link Requested". Anyone who
    knows the address can ask, so the record does not say that it was the member.
  - If the mail server does not take the message, the member is not told, since that
    would reveal the account. A line in the server's log says that one was not sent,
    and not whose.
  - With email off, the page tells the member to ask MLS staff for a link.
- **An administrator who cannot get in** and cannot be sent a link is restored by
  whoever runs the server ([operations](operations.md#restoring-an-administrator)).
- **Guessing a password.** After five wrong passwords for one email address within
  15 minutes, further sign-in attempts on that address are refused, the right
  password included, until the earliest of them is 15 minutes old. A successful
  sign-in starts the count again. A wrong code at the second step, and a wrong
  current password typed by a signed-in member, count as tries too; and for an
  account with a second step the right password alone does not start the count
  again, only a finished sign-in. The count is kept for any address, whether or
  not it has an account, so the answer does not reveal whether one exists. Both
  numbers are in [src/lib/rules/local.ts](../src/lib/rules/local.ts). What this
  does not do:
  - It does not stop someone trying one password against many addresses, or a
    flood of requests. Whatever stands in front of an installation still has to
    deal with those.
  - Anyone who knows a member's address can keep them from signing in for as
    long as they keep guessing. Setting a new password through a link starts the
    count again, so the member gets in at once, but more guesses count too.
  - A record of each failed attempt (the address and the time, never a password)
    is deleted when that address signs in or sets a password. Otherwise it is deleted, once a day
    old, the next time anyone tries to sign in, so it can stay longer on an
    installation where no one does.
- **Changing an email** changes the sign-in address with it, and ends any password
  link already sent, since that went to the old address. Making a link and changing
  an email are taken one at a time for each member, so a link is always for the
  address the member has when it is made, and only the newest link works.
- **Role and office.** Making a member an agent needs an office; making one MLS
  staff removes it. Moving an agent between offices is described below. A listing
  keeps the office recorded on it whatever happens to its agent.
- **Suspension.** Needs a reason. It denies access through every session the
  member has, at once; it does not delete those sessions, so reinstating restores
  access without a new sign-in. A suspended member can still sign in and is then
  refused everything. A change to a listing, a photo or a document
  that is under way at that moment goes one of two ways. If the suspension is
  recorded first, the change is refused and saves nothing. If the change has
  already reached the point of saving, it finishes, and the suspension waits
  for it and takes effect immediately after. A suspension never lands in the
  middle of a change. Their
  client links and photos stop working and their email alerts stop. Nothing of theirs is deleted, and reinstating restores it all.
- **Guards.** A staff member cannot suspend themself or change their own role.
  Every change to anyone's status or role is taken one at a time across the MLS,
  and the acting member's own authority is checked again inside that turn, so two
  staff who suspend each other at the same moment cannot both succeed.
- **The record.** Every administrative change is recorded with who made it, the
  old and new value, when, and the reason where one is required. Staff can read it
  on the member's page. Passwords and password links are never written to it.
- **No deletion.** A member is suspended, never removed, because history refers to
  them.

### Sign-ins and account security

On a member's page, for staff who may act on that account: "Manage staff" for a
staff account, "Manage members" for anyone else. Someone who holds only "Manage
members" sees none of this for a staff account.

- **The record.** Each sign-in and each refusal, each password change, and each
  thing staff do to the account's security, with when, the network address it came
  from, the browser, and who did it.
  - Nothing is recorded for a try at an address that is not an account.
  - The address and browser are as reported to the installation. Whoever sends a
    request can make them up unless something in front of the installation
    replaces them, so they are a help in looking, not proof.
  - A network address is personal information. An entry cannot be changed, and the
    database refuses to delete one younger than 365 days; the scheduled command
    removes older ones.
  - A member sees their own recent sign-ins and refusals on their account page.
- **An account believed stolen: lock it down.** With a reason. At once the member
  is signed out everywhere, their password is removed, and any link to set a
  password or a second step stops working. Their face or fingerprint sign-in is
  removed, since whoever had the account may have added a device of their own.
  Their authenticator app, where they have one, is left as it is.
  - While it is locked down the account opens nothing, whatever session or
    password it may hold, and "Forgot password?" sends it nothing: the mailbox may
    be in the same hands. Whoever asks is told nothing different.
  - The member gets back in only by a password link that staff send from the same
    page. Send it when you are sure of who you are dealing with. If their mailbox
    may be in the wrong hands too, change their sign-in address first.
  - This is not the same as a password that is merely too short for the rules,
    which its owner replaces at their next sign-in. A stolen password must not be
    allowed to reach the page that chooses its replacement, and here it cannot.
  - Nobody locks down their own account.

### Two-step sign-in

A member may add a second step to their sign-in: after the password, a six-digit
code from an authenticator app on their phone. The right password alone then signs
nobody in. Members set it up, replace it and turn it off themselves
([your account](agent-workflows.md#your-account)).

- **Who must have one** is this MLS's choice, under Administration, **Sign-in
  security**: nobody (as installed), MLS staff, or everyone. It is changed by
  whoever holds "Manage staff", with a reason, and every change is kept.
  - Anyone it covers who has none is taken to set one up before they can do
    anything else: at their next sign-in, or at their next click if signed in.
    That includes whoever saves the setting.
  - Nobody it covers can turn theirs off.
  - Requiring it of MLS staff is the first thing to do: a staff account can change
    everyone else's access.
- **Trusted devices.** At the code, a member may tick "Trust this device". That
  browser then signs in with their password alone until 30 days after the account
  last gave a code, however often it signs in; then it is asked for a code once.
  The same page switches this off for the whole MLS, and a device trusted before is
  then asked for a code from that moment. Trust ends when the member changes or
  resets their password, replaces their authenticator, or asks; and when staff
  reset their second step or lock the account down. A wrong password is refused on
  a trusted device as anywhere.
- **Face or fingerprint sign-in counts as a second step.** A member it covers who
  has none is offered that first, and an authenticator app as the other way. With
  either, they owe nothing more. See [below](#face-or-fingerprint-sign-in).
- **Who has it on** is shown on the Members list and on each member's page, to
  staff who may act on that account.
- **A member who has lost their phone** signs in with their password and one of the
  ten recovery codes they were given at set-up. Each works once.
- **A member who has lost their phone and their recovery codes** needs you. On
  their page, **Reset their second step**, with a reason and a tick that you have
  confirmed who you are dealing with.
  - **Confirm it by a way set up beforehand,** such as calling a telephone number
    already on file. Not by replying to the email or message that asked. OSMLS
    cannot make this check for you, and it is the only thing between the account
    and someone who has the member's password and mailbox.
  - The reset signs them out everywhere and cancels the old authenticator, its
    recovery codes and any trusted device. They are emailed a link that works once,
    for 24 hours. With that link and their password they are let in only as far as
    setting up a new authenticator. The password alone opens nothing, and neither
    does the link.
  - With email off, the link is shown once to you to pass on. If their mailbox may
    be in the wrong hands, change their sign-in address first: that ends a link
    already sent.
  - Someone who uses the link and does not finish needs you to reset again.

### Face or fingerprint sign-in

A member may sign in with their face, their fingerprint or their device's PIN, and
type nothing. This is a passkey. Their own phone or computer checks them, and
OSMLS holds only a public key, which signs nobody in. It cannot be typed into a
fake site. Members turn it on with a tick box as they sign in, and manage it
themselves ([your account](agent-workflows.md#your-account)).

- **The password goes on working beside it.** A member with a passkey may use
  either. So a passkey makes signing in easier and safer where it is used, and a
  stolen password is as much use as it was before. An MLS that wants more
  requires a second step, above.
- **Where a second step is required,** a passkey is one by itself: the device
  must have checked the person, and OSMLS refuses an answer from one that did
  not. A member whose only second step is a passkey cannot sign in with their
  password alone. They use the passkey, or you reset their second step.
- **It needs HTTPS,** and it belongs to this installation's web address. If the
  address changes, members sign in with their passwords and turn it on again.
- **Shared computers.** Anyone who can unlock a device can use a passkey on it.
  The screens say to use it only on a device that is the member's alone.
- **Kept by Apple, Google or Microsoft.** Most passkeys are kept in the member's
  account with one of those, and follow them to their other devices. That is
  outside OSMLS. The member's page shows how many times it is set up, not where.
- **Every use is in the account's record:** set up, removed, signed in, and
  refused.
- **Changing it asks for proof.** Straight after signing in a member may set one
  up with nothing more asked. Later, adding or removing one asks for their
  password, and a code as well where they have an authenticator app. A member
  whose only second step is a passkey proves themself with it.
- **Removing a member's.** On their page, **Remove their face or fingerprint
  sign-in**, with a reason: for a device lost or sold, or a sign-in they do not
  recognise. Every one is removed, they are signed out everywhere, and they sign
  in next with their password. Where it is their required second step, reset
  their second step instead: that removes it and sends the link.
- **Locking an account down removes it too.**
- **Not tried:** Windows and Android devices, and security keys that plug in.
  It has been used on a Mac and an iPhone.
  - Nobody resets their own.
- **A member who has lost their password and their authenticator** can set a new
  password with "Forgot password?", and it will sign them in nowhere until you
  have reset their second step as above.
- **An administrator with nobody to reset theirs** is restored by whoever runs the
  server ([operations](operations.md#restoring-an-administrator)), which clears
  their second step with their password.
- **Limits on guessing codes.** Besides the count kept with passwords, five wrong
  codes end a sign-in half done, so the password is asked for again, and ten wrong
  in a row lock that account's second step for 15 minutes.
- **What is not offered:** codes by text message or email, passkeys or biometrics,
  single sign-on, a list of a member's trusted devices (they can only all be
  forgotten together), and a way to make new recovery codes without replacing the
  authenticator.
- **Software, not people.** A feed's token is not asked for a code under any
  setting: it is issued by staff, limited in what it can read, and revoked on the
  [data access](data-exchange.md) page.


## Offices and brokerages

MLS staff can add an office,
change its details, group offices into a brokerage, deactivate and reactivate an
office, and move an agent from one office to another, at **Offices** in the page
header and on each member's page.

- **Who may.** Staff who hold "Manage offices".
- **A brokerage is a record of its own.** It has a name, and offices belong to it:
  a main office and its branches, one level deep, or an office standing alone. A
  branch's main office must itself be a main office, an office with branches
  cannot become a branch, and an office cannot be its own main office. An office
  entered alone begins a brokerage named for it.
- **A listing records three things:** the brokerage that holds its agreement, the
  office that services it, and the agent assigned to it. The first is set when the
  listing is made, to its office's brokerage, and does not change when offices are
  regrouped.
- **Office-only documents and showing details** stay with the one office named on a
  listing, not its whole brokerage, and only while that office is still with the
  brokerage that holds the listing.
- **An active agent is always in an active office.** An office with active agents
  cannot be deactivated; staff move or suspend them first. An inactive office
  cannot be given an agent by any route: adding a member, making MLS staff an
  agent, moving an agent, or reinstating one. A suspended agent can be moved, so
  that they can then be reinstated.
- **An active branch always has an active main office.** A main office with active
  branches cannot be deactivated, and an active branch cannot be added under,
  moved under, or reactivated under an inactive main office.
- **Moving an agent** needs a reason. Their listings keep the office recorded on
  them and still name them as the listing agent.
  - **Within one brokerage** (a main office and its branches) nothing else changes:
    they go on working on their listings.
  - **To another brokerage,** they can no longer change the old brokerage's
    listings, photos or documents, or read what only the listing agent may read.
    The listing page tells them so. Until a listing is dealt with, only MLS staff
    can change it, as a correction with a reason. OSMLS has no way yet to pass a
    listing to another agent.
  - The same follows if their office is moved to another brokerage.

  What the old office's membership let
  them see of colleagues' listings goes on their next request, including in a
  session already open, and the new office's comes. Saved work, client links, and
  alerts are untouched.
- **Changing an office's brokerage** needs a reason. Put under another main office,
  the office joins that office's brokerage; made a main office again, it begins a
  brokerage of its own. **Its listings do not move.**
  - The brokerage that held them still holds them.
  - The office that left, and everyone in it, can no longer change them or see what
    is confidential in them: agent-only and office-only documents, showing details
    once off the market, and when the agreement ends.
  - The brokerage the office joined has no authority over them.
  - Their history and days on market are untouched.

  Where the office has open listings, the screen says how many and what follows,
  and the change is refused until staff confirm they are authorized to make it.
  The number is kept with the reason. Afterwards the office's page says how many
  listings it services that another brokerage holds, and offers staff their
  transfer (see "A listing changing hands" below). Until each is transferred or
  reassigned, the brokerage that holds it works on it through its responsible
  broker and managers.
- **Changes OSMLS makes by itself.** A listing's history can record a change that
  no person made: it shows OSMLS as the author, with the rule that was applied in
  words, and where the rule came from settings, which version of them. OSMLS is
  never shown under a member's name. Expiring a listing whose agreement has ended is
  the one such change so far.
- **Reasons and the record.** Deactivating, reactivating, moving, and changing a
  brokerage each need a reason. Every change to an office is recorded with who, what, and when, and is
  shown on the office's page; a move is recorded on the member.
- **One at a time.** Every change to an office's status or brokerage, and every
  move and reinstatement, takes the same MLS-wide turn as status and role changes,
  so each rule is checked against a state nothing else is changing. Tests race a
  move, a reinstatement, and a regrouping against a deactivation.
- **No deletion.** Listings and history refer to offices.

### Positions

A position is something a person holds in a brokerage. It is not a kind of account.
Staff who hold "Manage offices" put a member into a position, and take them out, on
the office's page, each time with a reason.

- **Three positions:** Responsible Broker, Manager, and Administrator. Each is held
  for one office or for the whole brokerage. A person may hold more than one.
- **Who can hold one.** An active member with that brokerage. A responsible broker
  and a manager are agents. An administrator is an agent or brokerage staff.
- **One responsible broker at a time,** for each office and for the whole brokerage.
  Putting someone in where there is one already replaces them in the same act. The
  one replaced keeps their account, their listings and their history: only the
  position changes hands, and each of their records says so.
- **Who answers for an office:** its own responsible broker, or failing that the
  responsible broker for the whole of its brokerage. The office's page says who.
- **Nobody is appointed for you.** After an upgrade, and for a new brokerage, there
  is no responsible broker until staff put one in. Nothing stops working without one.
- **A brokerage with agents keeps its responsible broker.** Once the whole brokerage
  has one, they are replaced, not removed: ending the position, moving them to
  another brokerage, or making them brokerage staff is refused until someone else
  holds it. Suspending them is never refused. While suspended they keep the position
  and it counts for nothing.
- **What ends a position without anyone ending it:** its holder leaving the
  brokerage, its holder becoming a kind of member that cannot hold it, and its
  office going to another brokerage. Moving between offices of one brokerage ends
  nothing. Each ending is recorded on the member with the reason.
### What a position allows

A position gives authority over listings, as far as it reaches.

- **How far it reaches.** A position held for one office reaches the listings
  serviced from that office. One held for the whole brokerage reaches every listing
  the brokerage holds. In both cases only listings held by that brokerage: an
  office that has joined from another brokerage brings no listings under it.
- **What all three may do.** Work on a listing as its agent can: change its fields
  and status, and add, change and remove its photos and documents. They are shown
  its documents, showing details and compliance flags as its agent is.
- **Where it stops.** At what the agent may do. A listing that has ended, or whose
  agreement has run out, is still changed only by MLS staff, as a correction.
- **The date an agreement ends** is shown to the responsible broker and managers,
  who may extend it as the agent may. An administrator is not shown it, is not
  asked it, and cannot change it; the date recorded stays when they save. The same
  goes for an agent's assistant.
- **Recorded as theirs.** Each change is in the listing's history under the name of
  whoever made it, with the position they made it by: "As Manager". The listing's
  own agent acts as its agent whatever else they hold.
- **Taken away at once.** Authority is worked out afresh each time something is
  read or saved. It is gone the moment the position ends, its holder is suspended,
  its holder leaves the brokerage or can no longer hold it, or the listing's office
  goes to another brokerage. A form opened before and sent after saves nothing.
- **Expiry notices.** The agent is told as before. Where the agent cannot be
  told, because they have left the brokerage or are suspended, the responsible
  broker is told in their place: the office's own, or failing that the
  brokerage's. If there is none, or they are suspended too, nobody is told; the
  listing is on the staff list of agreements needing attention all the same.

### A listing changing hands

A listing never moves by itself: not when its agent leaves or is suspended, and not
when its office goes to another brokerage. There are two ways it changes hands.

| | Reassigning | Transferring |
| --- | --- | --- |
| What it is | Giving the listing to another agent of the brokerage that holds it | Taking the listing to another brokerage |
| Who does it | A responsible broker or manager whose position reaches the listing, or MLS staff | MLS staff only |
| Needs | A reason | A reason, and who authorized it |
| Changes | The listing's agent, and its office to that agent's | Its brokerage, office and agent |

- **Reassigning.** On the listing's page, under **Agent and brokerage**. The agent
  chosen must be an active agent of the same brokerage. A manager of one office can
  give a listing only to agents in offices their position reaches; the responsible
  broker for the whole brokerage can give it to any.
- **Listings needing an agent.** A responsible broker or manager has a page, linked
  from **My listings**, listing the open listings they answer for whose agent cannot act: suspended,
  gone to another brokerage, or in an office that has gone. They can work on each
  meanwhile, and give all of one agent's to another agent in one go, with one
  reason. Only the listings the page showed are given. If any of them has changed
  since, none is given and the page shows them as they now are. Nobody else has
  this page.
- **Transferring.** On the listing's page, MLS staff enter the member ID of the
  agent it goes to. They are then shown which brokerage the listing would go to
  and what goes with it, and give a reason and who authorized it. OSMLS records
  whose word it was as staff wrote it; it does not decide whose word is enough.
  - A transfer is of the listing as staff were shown it. If anything about the
    listing has changed since, such as another transfer, a document added, or an
    edit, nothing is transferred and staff look again.
  - A transfer is held to the brokerage staff were shown. If the agent has gone to
    another by the time it is sent, nothing is transferred and staff look again.
    The same holds for listings following an office: if the office is no longer in
    the brokerage the page showed, nothing is transferred.
  - The listing's documents, showing instructions and the date its agreement ends
    go with it and are then seen by the new brokerage's people. The screen says so.
    Correct or remove first anything that should not go.
  - The brokerage that held it, and its agents, lose it at once.
- **After an office changes brokerage,** the office's page lists the listings left
  with the old brokerage. Staff tick those whose sellers and brokers have agreed to
  go, and transfer them together, each to the agent it has now. It is all or none.
  A listing whose agent is not an active agent of the new brokerage is transferred
  from the listing itself, to an agent staff choose.
- **What stays the same.** The listing's status, dates, agreement, photos,
  documents and history. Changing hands by itself does not change a listing's days
  on market. Where the MLS's market-time settings restart the cumulative count for
  a change of brokerage between one listing and the next, a transferred listing is
  counted as the new brokerage's.
- **A listing that has ended** keeps the agent and brokerage it had.
- **On record.** Each change is in the listing's history: who was its agent, office
  and brokerage before and after, each brokerage by name and by its own key so that
  two of one name are told apart, who made the change and in what position, the
  reason, and for a transfer who authorized it.

### Closing an office

An office is closed in one sitting, from its page: **Close this office in one
sitting**. It is for staff who hold both "Manage offices" and "Manage members".

- **One screen,** in three steps. People and listings are dealt with the same way:
  tick rows, then say what happens to them.
  1. **Decide what happens to people.** Everyone begins undecided. Tick people,
     all of them, or the remaining ones, then move them to another active office
     of the same brokerage or suspend them. Each row then says what will happen
     to that person and to their listings. To change a decision, tick the person
     again. Nothing is chosen for you.
  2. **Resolve listings.** A listing whose agent is moving goes with them and is
     not asked about. Listings whose agent is suspended, or has already gone, are
     listed: tick some or all, or the remaining ones, and choose the agent who
     takes them. All of one agent's listings can go to one person, or be divided
     among several, or be given one by one.
  3. **Review, then confirm.** The review says in words what will happen,
     including who is given which listings. Nothing is saved until you confirm
     it there, with the reason.
- A running count shows people moving, people suspended, listings moving with
  their agents, listings given to another agent, and what is still to decide.
- Someone leaving for another firm is moved by themself before the office is
  closed.
- **Listings.** Each stays with the brokerage that holds it.
  - A listing whose agent is moved goes with them to their new office. Nothing else
    about it changes.
  - A listing whose agent is suspended here, or who already cannot work on it, is
    given to an agent you choose for it. Every such listing must have one before
    the office can be closed.
- **One reason,** recorded on every change: each move, each suspension, each
  listing, and the office.
- **All of it or none of it.** Nothing is saved until everything can be. If one
  choice is missing or cannot be made, nothing changes: nobody is left in a closed
  office, and no open listing is left serviced from one or with nobody able to
  work on it.
- **What you were shown is what is done.** If anyone has joined or left the office,
  any of its listings has changed, or the office itself has gone to another
  brokerage, since the screen was drawn, nothing is saved
  and the screen is shown again as things are.
- **With the office,** positions held for it end. Positions for the whole brokerage
  are untouched. A suspended agent's assistants end, as with any suspension; an
  agent who is moved keeps theirs.
- **Dealt with first.** An office cannot be closed while it has an active branch,
  or while it services open listings that another brokerage holds. The screen says
  which, and nothing can be chosen until it is put right.
- A listing's days on market are not changed by any of this.

### Assistants

An assistant is a member appointed to one agent. They sign in as themself, and can
do, to the listings that agent is the listing agent of, what the agent can do as
their agent. An assistant may be an agent or brokerage staff of the same brokerage.

- **How one is appointed is a setting,** at **Administration**, then **Assistants**,
  kept by staff who hold "Manage settings", with a reason and a version for each
  change:

  | Setting | An appointment takes effect when |
  | --- | --- |
  | The agent | The agent names them |
  | The broker | The agent names them, and a responsible broker or manager whose position reaches the agent's office approves |
  | MLS staff (as installed) | MLS staff make it |

  Staff who hold "Manage members" can appoint an assistant on an agent's page
  whatever the setting, with a reason. A change of setting decides how the next
  one is made; those already made stand. A request still waiting for a broker is
  held to the setting in force when it is approved: once only MLS staff appoint,
  a broker can decline it and cannot approve it.
- **Who can end one:** the agent, a responsible broker or manager whose position
  reaches the agent's office, and staff who hold "Manage members". Agents and
  brokers do this on their **Assistants** page, linked from **My listings**; staff
  on the member's page. Brokerage staff have **Assistants** in the menu.
- **What an assistant has.** For that agent's listings: changing fields and status,
  photos and documents, and seeing its documents and showing details as the agent
  does. Their **Assistants** page lists the agents they assist and those
  agents' open listings.
- **What an assistant never has.**
  - The date the listing's agreement ends. They are not shown it, are not asked
    it, and cannot change it; the date recorded stays when they save. Someone who
    assists and also holds a manager's or responsible broker's position of their
    own is shown it by that position.
  - Anything from a position the agent holds. If the agent is made a manager or
    the responsible broker, the assistant still has that one person's own listings.
  - Anything the agent may not do: a status change kept for the office, a listing
    that has ended, a listing whose agreement has run out.
  - Anything passed along. If Alex assists Jordan and Riley assists Alex, Riley has
    Alex's own listings and nothing of Jordan's.
  - The agent's place: an assistant cannot enter a new listing for the agent,
    reassign a listing, or name further assistants.
- **On record.** What an assistant changes is in the listing's history under their
  own name, "As Assistant, on behalf of" the agent. Each appointment, request,
  approval and ending is on both members' records.
- **What ends one without anyone ending it:** either person being suspended; either
  leaving the brokerage; the agent ceasing to be an agent; either becoming MLS
  staff; their office going to another brokerage. It does not come back with a
  reinstatement, and does not follow anyone to another firm: it is made again.
  Moving between offices of one brokerage ends nothing.
- **Taken away at once.** Who a member assists is read afresh with each request and
  again inside each save, so an assistant with a form open when the appointment
  ends saves nothing.

Not included: brokers appointing their own position holders, brokers releasing
and accepting transfers themselves, an assistant entering new listings for an
agent, teams, and licence or membership data.

## Staff permissions and market-time settings

**Staff permissions.** Administration is divided into capabilities, each held
by individual staff accounts:

| Capability | Allows |
| --- | --- |
| Manage members | Add, edit, suspend, reinstate and move agents; change their email; send them password links; see their sign-ins, lock down their account and reset their second step |
| Manage offices | Add, edit, deactivate and reactivate offices; group them into brokerages |
| Manage settings | Change the market-time settings, the expiry rules, who may make each status change, how assistants are appointed, and whether listings may be filed for their brokerage alone |
| Manage compliance | See and close flags, and say which earlier listing a listing continues (see compliance flags, below) |
| Manage data access | Add and revoke the outside systems that may read the data exchange feed (see the [data exchange guide](data-exchange.md)) |
| Import listings | Load new listings from a file on behalf of agents (see [importing new listings](data-exchange.md#importing-new-listings)) |
| Manage staff | Add staff accounts, change a role to or from staff, grant and revoke capabilities, do any member action to a staff account, and set who must have a second step at sign-in |

- **They divide administration and nothing else.** Every active staff account can
  still correct any listing and see all documents and showing instructions, as
  before.
- **Managing members is not managing staff.** Someone who holds only "Manage
  members" cannot add a staff account, change a role to or from staff, or edit,
  suspend, change the email of, send a password link to, lock down, or reset the
  second step of a staff account, or see its sign-ins. So they cannot take one over.
- **Granting.** Only a holder of "Manage staff" grants or revokes, on the staff
  member's page, with a reason, and it is written to that member's change record.
  A new staff account starts with none. Making staff an agent takes theirs away.
- **Only on an active staff account.** A capability recorded on an agent or on a
  suspended account allows nothing.
- **Decided inside the operation.** Who is acting and what they are acting on
  are both read again inside the protected step, not taken from what the request
  saw. An agent who became staff while an email change for them was waiting is
  treated as staff; a capability revoked while an action was waiting refuses it.
  A revocation applies to a session already open at its next action.
- **Someone can always manage staff.** The last active account holding "Manage
  staff" cannot give it up, be suspended, or be made an agent, including when two
  such changes are made at the same moment. An administrator may give up their
  own while another remains.
- **Upgrading.** Every existing staff account, active or suspended, is given the
  four capabilities above other than "Manage compliance", so nothing changes
  until someone narrows it.

**Market-time settings.** Staff who hold "Manage settings" change the six settings
at **Administration**, then **Settings**. No redeployment or restart is involved.

- **Limits.** At least one status must gain days, chosen from the standard
  statuses other than Closed, Canceled, Expired and Withdrawn. The relisting gap
  is a whole number from 0 to 365. The time zone is an IANA name. These limits are
  OSMLS's choices.
- **The record.** Each save needs a reason and is kept as a new version with who
  made it, when, and the old and new value of each setting changed. Earlier
  versions are never altered. The screen shows them all.
- **Two people editing.** A save made from a version that is no longer in force is
  refused, and the current values are shown.
- **It recalculates the past.** A saved change applies to every listing, past and
  present, from the next page or run. Figures are not stored, so there is one
  policy at a time: no effective dates, and no record of what a figure used to be.
  The screen says this, and asks for confirmation, before saving.
- **One version per operation.** A page, an action, and the scheduled alert run
  each use one version of the settings from start to finish, whatever is saved
  meanwhile. Nothing in the application reads the starting values in code.
- **Time zone.** It also decides calendar dates elsewhere, such as the date a
  listing went on the market and the dates on a member timeline. Dates and times
  already stored are never rewritten; a new zone applies to dates worked out from
  stored times, and to dates stored from then on.
- **Alerts.** A settings change alone sends no email.

Not included: custom roles or groups, staff limited to particular offices,
permissions for agents or brokers, settings that apply from a date or differ by
office, and settings for comparables.

## Who sees a listing

A seller can keep a listing's address, or the whole listing, from public display.
Agents record that on the listing; the
[agent guide](agent-workflows.md#who-sees-a-listing) says what each choice does.
Staff have two things to know.

**Whether this MLS takes listings filed for the listing brokerage only.** This
is the MLS's own policy, set at **Who sees a listing** in the administration
menu by staff who hold *Manage settings*.

- **As installed, it does not.** Installing or upgrading changes nothing for anyone.
- **Turning it on** adds the choice to the entry form, the edit page and the
  import file. Each such listing needs the agent's confirmation that the seller
  signed the instruction.
- **Turning it off** stops new listings being filed this way, from the next
  save. A listing already filed stays exactly as protected as it was until
  someone with authority over it changes it. An import previewed while the
  setting was on creates no such listing after it is turned off.
- **Every change needs a reason** and is kept, with who made it and when. The
  page shows them all.

**What staff see.** Active MLS staff see every listing, including one filed for
its brokerage alone, and can correct it with a reason as any other. A staff
correction that would change who sees a listing is held to the same check as an
agent's: it is refused if the choice was changed after the page was opened.

- **Other members are told nothing.** A flag cannot be raised on a listing the
  member cannot see, and it is neither counted nor named in another listing's
  cumulative days on market for them.
- **Feeds.** A listing filed for its brokerage alone is in no feed. A listing
  kept from public display is in the full feed, marked, and not in the public
  display feed. See [the data exchange guide](data-exchange.md#feeds-and-file-export).
- **Sites that read the feed.** OSMLS tells a reader when a listing leaves its
  feed, through the feed's log of changes. Whether a site then removes the
  listing, its address and the photos it already copied is up to that site.
  Before relying on a seller's choice in public, check that each site reading
  the public display feed follows the log.

Not included: rules or time limits on held-back listings, a different policy for
each brokerage or office, and a brokerage choosing for all its listings at once.

## Listing expiry

A listing leaves the market when its listing agreement ends. MLS staff see this on
the **Listing expiry** screen; those who hold "Manage settings" change its rules.

- **The rules are this MLS's own.** For each status a listing can be in, a number of
  days after the agreement's last day, or blank for never. 0 is the end of that day,
  in the MLS's time zone. And a number of days of warning to the listing agent, 0 for
  none. MLSs differ on these, which is why they are settings.
- **As shipped:** Coming Soon, Active, Hold and Withdrawn expire at the end of the
  last day; Active Under Contract and Pending never do by themselves; 7 days'
  warning.
- **A change is a new version,** with who made it and why, shown in the change
  record. Nothing stored is altered.
- **A change never reaches back.** A new rule for a status applies to agreements that
  end after it was saved, however many days the rule then waits. A listing whose
  agreement had already ended at that moment is left exactly as it is. So making Pending listings expire does not take every overdue
  pending sale off the market the moment it is saved. The screen says this before
  you save, with how many open listings are past their dates now. Changing something
  else, such as the days of warning, does not disturb a rule that was already in
  force.
- **How a listing is expired.** The scheduled command does it, about once an hour as
  shipped, each listing by itself. It reads only the listings that are due, so
  listings the rules leave alone, however many, never delay one that is. The status change is dated to the end of the
  agreement's last day, so days on market are right however late it runs; the
  listing's last-modified time is the real time, which is what a system reading the
  feed asks about. History shows OSMLS as the author, with the rule in words and the
  settings version.
- **Until it is marked,** searches and the feeds show the listing in its earlier
  status: up to an hour as shipped, longer if the scheduled command is not running.
  Its agent cannot change it, its photos or its documents in that time. Run the
  command more often to shorten it.
- **Staff can always correct.** Extend an agreement that was extended, or put an
  expired listing back with a new date. A listing cannot be moved, by anyone, into a
  status it would at once expire from: give it the new date in the same correction.
- **What is left to staff,** listed on the screen:
  - open listings past their agreement's date, because their status never expires or
    because a rule changed after they ran out;
  - open listings whose agent has left the brokerage or is suspended, which only staff
    can change and nobody is warned about;
  - open listings with no date, entered before it was asked for, which never expire
    by themselves.
- **Email.** With no email set up, nothing is sent and listings expire all the same.
  A warning the mail server did not take is tried again at the next run.

Not included: agents bringing back their own expired listing, rules that begin on a
future date or differ by office or property type, closing a pending sale on a date,
and telling a system that reads the public feed that a listing has left it.

## Who may change a listing's status

Who may move a listing from one status to another is this MLS's policy, kept at
**Administration**, then **Status changes**, by staff who hold "Manage settings".

- **For each change,** from a status a listing is in to one it might go to, one of:

  | Setting | Who may make the change |
  | --- | --- |
  | Agent | The listing agent, and anyone with a position that reaches the listing |
  | Office | Only the responsible broker or a manager whose position reaches it |
  | Staff | Only MLS staff, as a correction with a reason |

- **As installed,** and after an upgrade, the setting says what OSMLS did before:
  the changes a listing agent could make are for the agent, and every other change
  is for staff. Nothing changes until staff change it.
- **Changing it** takes a reason and makes a new version. Earlier versions are
  kept, and the screen lists each change with who made it, when and why. A save
  based on rules someone else has since changed is refused, and shows the current
  ones.
- **It takes effect at once,** for the next change anyone makes. It alters no
  listing and nothing already done. A form opened before and sent after is held to
  the rule in force when it is sent.
- **An office-level change is recorded as made by that position,** "As Manager",
  even when the manager is also the listing's own agent.
- **What it does not decide.** MLS staff can always correct any listing. A listing
  that is Closed, Canceled or Expired is changed only by staff, whatever the
  setting says. What a status needs, such as a close price and date for Closed, and
  an agreement that has not run out, is checked as before whoever is acting. The
  status a new listing may start in is not part of the setting.
- The setting is by standard status. An MLS's own names for statuses are not yet
  supported.

## Fair housing reminders

OSMLS reads a listing's public remarks as they are written, for common wording
about who should live in a home, and shows the writer a reminder that quotes the
wording and says why it may matter. The
[agent guide](agent-workflows.md#fair-housing-reminders) describes what an agent
sees.

**What it is for.** Helping an agent notice wording before it is published.
Together with members' reports (below), it is a way for an MLS to identify
possible fair housing problems in remarks and have them corrected.

**What it is not.** It is not a compliance check, and OSMLS does not decide
whether a listing complies with fair housing law.

- It knows eleven kinds of plain statement and nothing else. When tried on
  invented remarks it caught about half of plainly worded concerns, and none
  that were only hinted at. Wording it has no rule for passes without a word.
- It reads words, not meaning, and does not look at photographs.
- It follows the federal Fair Housing Act's classes, and also points out
  wording about age, marital status and housing vouchers, which many states and
  some federal housing programs protect. It does not know your state's or
  city's law, and says so where rules vary.
- A listing with no reminder has not been cleared.

**It only advises.** Nothing is blocked, changed or removed. OSMLS keeps no
record of which reminders a member saw or what they did, and notifies no one.
Acting on a listing's wording is the MLS's decision, taken the ordinary way.

**Turning it on or off.** Staff who hold *Manage settings* choose at
**Fair housing** in the administration menu. It is on as installed, read by the
built-in rules. A change needs a reason, takes effect the next time a listing
or draft is opened, and is kept with who made it and when. Off, OSMLS says
nothing about the wording of remarks.

### AI reading (optional)

An MLS that wants a better reader than the eleven built-in rules can have an AI
service read the remarks instead. OSMLS works fully without this, ships with no
key, and has it off as installed. The MLS uses an account of its own with the
provider and pays the provider itself.

**What changes.** With AI reading on, about a second after a member stops
typing, OSMLS sends the remarks to the provider with one fixed question: does
any wording here suggest a preference about who should live in the home? If the
answer is yes, the member sees a reminder that quotes their own words. The
sentence around the quotation is written by OSMLS, not by the AI, and OSMLS
shows nothing unless the quoted words are in the remarks exactly.

- **One reader at a time.** With AI reading on, the AI's reminder is shown and
  the built-in rules' are not. The AI points out one wording at a time, and
  reads again after each change.
- **The built-in rules answer whenever the AI cannot:** the provider is slow
  (over eight seconds), fails, refuses, or gives an answer OSMLS cannot check;
  the month's limit is reached; or the key is taken away. Nobody has to do
  anything, and the member is not told which reader spoke. OSMLS does not try a
  failed request again.
- **Remarks already on a listing or draft when it is opened** are read by the
  built-in rules, and sent nowhere, until someone changes them.
- **It still only advises.** Nothing is blocked, and no record is kept of what a
  member wrote, what the AI answered, or which reminders anyone saw.

**What is sent, and to whom.** The text in the public remarks box as it is
typed, and the fixed instruction. That includes remarks that are never saved or
published. OSMLS adds no address, listing number, member, office or photograph,
but whatever a member types into the remarks goes with them: a name, an
address or a telephone number written there is sent. Members are told under the
remarks box, before anything is sent, which service reads it. If the provider
is changed while a member has a form open, nothing more is sent from that form,
and the built-in rules answer there until it is reloaded.

**Who causes a check.** Only someone writing remarks they may write: an agent
on a draft, or whoever may change that listing. Nobody else's typing is sent or
counted.

**What OSMLS keeps.** For each month: how many checks were made, how many the
provider did not answer, how many times the built-in rules answered after the
limit, and the token counts the provider reported. Nothing else.

**What the provider keeps** is in its own terms, which you should read before
turning this on. As we read them on 2026-12-30:

- OpenAI says data sent to its API is not used to train its models unless you
  opt in, and that it may keep requests and answers for up to 30 days to watch
  for abuse. Keeping nothing needs its approval. OSMLS asks it to store nothing
  beyond that.
- Anthropic says it deletes requests and answers within 30 days by default, and
  that keeping nothing is arranged with each organization. The model OSMLS uses
  requires 30 days' retention unless your organization qualifies otherwise.

These terms change. Yours may differ. Turning this on is the MLS's decision.

**Setting it up.** The person who runs the server chooses the provider and puts
its key in the server's settings (see the
[installation guide](installation.md#ai-reading-of-remarks-optional)). The key
is never stored in the database and no screen shows it. Then staff who hold
*Manage settings* choose **Yes, by an AI service** at **Fair housing**, set how
many checks a month the MLS allows, and give a reason. Without a provider on
the server that choice cannot be made. The page shows which provider is
connected, this month's count against the limit, and how often the built-in
rules had to answer.

| Provider | Model | Time to answer, in our test | Cost for 1,000 checks, in our test |
| --- | --- | --- | --- |
| OpenAI (recommended) | GPT-6.2 Sol | about 1.1 seconds | about $1.29 |
| Anthropic | Claude Opus 5.6 | about 0.8 seconds | about $4.77 |

Prices are the providers' in December 2026, for text the length of a listing
description. These two models are the ones that were tested, and no other can be
chosen.

**The monthly limit** is a count of checks, not an amount of money. Every pause
while someone writes remarks is one check, so one listing's remarks are usually
several. We have not measured how many checks a working MLS makes: start with a
limit you can afford at the prices above, and read the count on the settings
page after a few days. At the limit the built-in rules answer until the next
month, by the MLS's own calendar, and the settings page says that it happened.

**What the evidence says.** The built-in rules were run once on about 11,800
real residential sales descriptions from one market. Each AI reader was run
once on the same sample of about 2,100 of them: every description the rules
flagged, others chosen as likely to be harder, and a random draw of the rest.
The AI readers' figures for the whole set are estimates, made by counting each
sampled description for as many as it stands for.

- The built-in rules gave a reminder on about 1 description in 144. By that
  estimate the recommended AI reader would give one on about 1 in 40, and the
  other on about 1 in 36.
- The reminders were judged by an AI reviewer that was not told which reader
  had spoken. No person judged them. By its judgment, and the same estimate,
  about half of the recommended reader's reminders were clearly useful,
  somewhat under half borderline, and about 1 in 20 unnecessary. The
  recommended reader kept every one of the built-in rules' reminders that
  reviewer judged useful.
- Every phrase either AI reader quoted in the sample was in the description,
  character for character.
- On 300 remarks written to test it, the recommended reader flagged all 60
  plainly stated concerns, 21 of 30 worded indirectly, and 1 of 210 legitimate
  remarks. The other flagged 60, 29 and none. The built-in rules flag 31, none
  and none.

**Its limits.** It is not a compliance check either, and a listing that draws
no reminder has still not been cleared. About half of what it points out is
borderline, and it reminds on some wording the maintainer would let pass, such
as a home said to have room for a growing family. The judging was done by AI,
and the figures for the whole set are estimates from a sample; no working
agent has yet said whether these reminders help or get in the way. The descriptions came from one market. Real listings contain almost
no indirectly worded concerns, so that strength is shown only on invented
remarks. The instruction given to the AI is fixed and cannot be edited.

**Reports.** Any member can flag a listing with the category **Fair housing**
(see [compliance flags](#compliance-flags-and-relisting-links)). Those flags
come to **Flags** like any other, and staff who may correct a listing can
change its remarks, with a reason that is kept in its history.

**What stays with the MLS.** Deciding what its rules require, handling reports,
telling a member when wording must change, and treating members and applicants
alike in access to the MLS itself. OSMLS does none of these for you.

## Compliance flags and relisting links

The charter's "basic compliance workflow": a member flags a problem with a
listing, and MLS staff track it to a close. It is a record of reports and what
was done about them. It does not find problems by itself, and it is not legal
compliance.

**Flags.** On any listing, under **Flags**, any active member can report a
problem: a category from a fixed list (incorrect information, photos, remarks, fair
housing, status not updated, duplicate listing, market time or relisting link, other) and
a description.

- **A flag changes nothing.** It does not change, hide, or penalise the listing.
  If something needs correcting, staff correct it the ordinary way, with its own
  reason and history entry.
- **Who handles them.** Staff who hold "Manage compliance" see every flag at
  **Administration**, then **Flags**, narrowed by state, category, and listing office,
  and close each as Resolved or Dismissed with a note. A closed flag is final; a
  new problem is a new flag.
- **Who sees what.**

  | | Compliance staff | The member who raised it | Listing agent and listing office | Anyone else |
  | --- | --- | --- | --- | --- |
  | That the flag exists, its category and state | Yes | Their own | On their listing | No |
  | Description and closing note | Yes | Yes | Yes | No |
  | Who raised it | Yes | n/a | Never | No |
  | Who closed it | Yes | No | No | No |

- **Who raised it stays with compliance staff.** What the listing side is given
  is built without the reporter's name, member ID, email, or office; it is not a
  full record with parts hidden. But the description and the closing note are
  free text that the listing side reads, and nothing is redacted, so a flag is
  only as anonymous as what was typed. The form says so.
- **Limits.** One open flag per member, per listing, per category, and 20 flags
  per member per calendar day in the MLS time zone. Both hold when flags are sent
  at the same moment.
- **Not on reports.** Flags never appear on agent copies, client copies, or pages
  shared with clients.
- **No email.** Flags are seen in the application.
- **Upgrading.** "Manage compliance" is given to every account that holds "Manage
  staff".

**Relisting links.** Cumulative days on market follows the earlier listing of the
same property, found by parcel number and address. On a listing, compliance staff
can set one of three things, with a reason:

| Setting | Meaning |
| --- | --- |
| Automatic (the default) | The earlier listing is found by matching. |
| None | This listing continues no earlier listing. |
| A named listing | That listing, given by its listing number, is the earlier one. |

- **Naming a listing settles one question only:** that it is the same property.
  It is not checked against parcel, address, or the address-fallback setting, so
  it can repair a match that was missed.
- **Everything else still applies.** The relisting gap, where the gap ends, the
  brokerage rule, and how the earlier listing ended still decide whether the
  count continues. A named listing that fails them stays on record, and the count
  starts fresh.
- **Never past a sale.** If the property was sold between the two listings, the
  link is refused; if such a sale is entered later, the link stops being followed.
  The sale is recognised by matching, so if it is in truth a different property
  that was matched by mistake, correct its parcel number or address first.
- **Only an earlier listing** can be named, so a listing cannot continue itself
  and chains cannot loop.
- **It recalculates the past**, like a settings change: figures change wherever
  they are shown, from the next page or run.
- **The record.** Each change is in the listing's change history as a staff
  correction with its reason, which staff can read. Members see the resulting
  figures and which listings they include, not that staff set them.

Not included: finding problems automatically (but see
[fair housing reminders](#fair-housing-reminders), which advise the writer and
raise no flag), redacting free text, fines, deadlines, appeals, email about flags, flags on
members or offices, bulk actions, and rules that two listings are never the same
property.

## Listing fields

Some listing fields are described as data, so that a new one needs no programming, no
change to the database's structure and no restart. Number of stories, garage
spaces, bathrooms by type and association fees come with OSMLS. There is no screen for this yet: an operator loads a description from a
file.

```json
[
  {
    "name": "WaterfrontYN",
    "label": "Waterfront",
    "kind": "boolean",
    "propertyTypes": ["Residential", "Land"]
  }
]
```

```bash
pnpm fields:load waterfront.json
```

A ready-made one, for a private pool, is in
[fields/private-pool.json](../fields/private-pool.json).

The field is asked, checked, searched and recorded in change history from the next page
anyone opens.

| Part | What it says |
| --- | --- |
| `name` | The field's RESO Data Dictionary name, where it has one |
| `label` | What people see |
| `kind` | `number`, `amount` (money, to the cent), `boolean` (yes or no), or `choice` (one from a list) |
| `choices` | For a `choice`, the list |
| `increment` | For a `number`, what it goes up in. Left out, it is 1: whole numbers. Garage spaces use 0.5, so 2.5 is accepted |
| `minimum`, `maximum` | For a number or an amount, if there are limits |
| `propertyTypes` | Which property types are asked |
| `searchable` | Whether it is offered among the search page's filters. `false` to leave it out, for a field that means nothing by itself. One that can be searched stays so |
| `retired` | `true` to stop asking |
| `section` | The part of the entry form it is asked in: one that is there already, such as `Property` or `Association`, or any name you choose, such as `Water and irrigation`, which then appears. Left out, it is asked under "More about the property" |

- **All or nothing.** If anything in the file is wrong, nothing in it is loaded and the
  command says why.
- **Loading a field again changes it.** Give the whole description. Its name and kind
  cannot change, and its choices can be added to but not removed, because listings and
  saved searches depend on them. Choose the kind with care.
- **Nothing is deleted.** A retired field is no longer asked or offered. Listings keep
  their answers and history. A saved search that asks about it finds what it found
  before, and tells its owner the field is no longer in use. An answer goes only when the
  listing's property type changes to one the field does not apply to, as for any field.
- **Becoming stricter does not block old listings.** A new limit applies when an answer
  is next changed.
- **Not every field can be added this way.** One that needs a calculation, a link to
  other records, or a rule tying it to another field needs programming. The rules for
  bathrooms by type and association dues are in `src/lib/rules/field-relations.ts`. A
  payment frequency added to the list there is accepted on listings, but dues paid that
  way are left out of searches until that file says how many payments make a year.
- **Nothing is published.** A described field is not in any data feed, client copy,
  report, member's export or import. It is in a
  [full export](data-exchange.md#taking-everything-out-the-full-export), with its
  description.
- **Who may.** Whoever can run commands against the database. The command does not record
  who ran it.

## Keeping control of your MLS

Whoever runs OSMLS for your MLS holds everything it has. The MLS decides its own future
only if it holds these itself, and not only through its operator:

- **Its own copies of the backups,** taken regularly. Everything entered after the newest
  one you hold is what you could lose.
- **A copy of the settings file.** With it a backup carries on exactly as before. Without
  it, every member's second step at sign-in has to be reset, and the list of people who
  asked for no more email is lost.
- **Its own web address,** which members' bookmarks and face or fingerprint sign-in
  belong to.
- **An administrator on its own staff** who holds "Manage staff", and is not the operator.

Ask for the first two on a schedule, not on the day you need them. What each is for,
how to change who runs OSMLS with or without the outgoing operator's help, and how to
leave with everything you put in, are in
[changing who runs OSMLS, and leaving it](handoff.md).
