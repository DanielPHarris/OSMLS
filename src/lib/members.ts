import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, ilike, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "../db";
import { account, accountSecurity, historyTransactional, member, office, passkey, session, signInAttempt, twoFactor, user, verification, type Member, type Property } from "../db/schema";
import { can, canSeeMembers, capabilityOver } from "./access";
import { auth } from "./auth";
import { ListingError } from "./listings";
import { CAPABILITIES, MEMBER_STATUSES, ROLES, inAnOffice, type Capability } from "./lookups";
import { MailError, appUrl, mailEnabled, sendMail } from "./mail";
import { endAssistantsInvolving } from "./assistants";
import { endPositionsNoLongerHeld, mayStillHold } from "./positions";
import { recordAccountEvent, type Source } from "./account-events";
import { asStored, passwordProblem } from "./password-rules";
import { FORGOTTEN_LINKS_PER_HOUR, PASSWORD_LINK_HOURS } from "./rules/local";
import { latestSignInSettings, secondStepAskedOf } from "./sign-in-settings";

/*
 * Member administration: adding members, and suspending or reinstating their
 * access. Staff who hold "Manage members" may do this to agents; doing it to a
 * staff account, making one, or changing a role to or from staff takes "Manage
 * staff", which also grants and revokes capabilities (src/lib/access.ts).
 * Anyone else is answered as if the thing did not exist.
 *
 * Who the acting member is and what the target is are both read again inside
 * the protected step, never taken from what the request saw: an agent who has
 * since become staff is treated as staff, and a capability revoked meanwhile
 * refuses the action.
 *
 * Staff never type a member's password. A member sets their own through a
 * one-time link, which staff send, or which they ask for on the sign-in page.
 * This file makes the link, delivers it, and ends any earlier one. Only a hash
 * of it is kept, as the sign-in library keeps its own, and the library spends it.
 *
 * Suspension denies access through any session the member has; it does not
 * delete the session, so reinstating restores access without a new sign-in.
 *
 * A change to anyone's status or role is taken in turn across the whole MLS,
 * and the acting staff member's own authority is read again inside that turn,
 * so two staff acting on each other at once cannot both succeed.
 */

const notFound = () => new ListingError("Not found.");
const isKey = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

/** Held to the end of the transaction: one status or role change at a time. */
export const takeAuthorityTurn = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('osmls:member:authority'))`);

/** The acting member as they are now, inside the turn. Throws unless they hold one of the capabilities named. */
export async function actingStaff(tx: Tx, actor: Member | null, ...anyOf: Capability[]): Promise<Member> {
  if (!actor) throw notFound();
  const [now] = await tx.select().from(member).where(eq(member.MemberKey, actor.MemberKey));
  if (!now || !anyOf.some((capability) => can(now, capability))) throw notFound();
  return now;
}

/** The acting member, if they may act on this target as it is now. */
async function actingOver(tx: Tx, actor: Member | null, target: Member): Promise<Member> {
  return actingStaff(tx, actor, capabilityOver(target));
}

export type Change = { field: string; previous: string | null; next: string | null; type: string; reason?: string };

/** Writes administrative changes to a member or an office into the change history. */
export const recordChanges = (tx: Tx, actor: Member, resource: "Member" | "Office", target: { key: string; id: string }, changes: Change[]) =>
  tx.insert(historyTransactional).values(
    changes.map((c) => ({
      ResourceName: resource,
      ResourceRecordKey: target.key,
      ResourceRecordID: target.id,
      ClassName: resource,
      FieldName: c.field,
      PreviousValue: c.previous,
      NewValue: c.next,
      ChangeType: c.type,
      ChangedByMemberKey: actor.MemberKey,
      ChangedByMemberID: actor.MemberMlsId,
      OsmlsCorrectionReason: c.reason ?? null,
    })),
  );
const record = (tx: Tx, actor: Member, target: Pick<Member, "MemberKey" | "MemberMlsId">, changes: Change[]) =>
  recordChanges(tx, actor, "Member", { key: target.MemberKey, id: target.MemberMlsId }, changes);

export function checkedReason(reason: unknown): string {
  const why = typeof reason === "string" ? reason.trim() : "";
  if (!why) throw new ListingError("Give a reason.", { reason: "A reason is required." });
  if (why.length > 500) throw new ListingError("Keep the reason to 500 characters.", { reason: "Use 500 characters or fewer." });
  return why;
}

const emailInput = z.email("Enter one email address.").max(254).transform((v) => v.toLowerCase());
const detailsInput = z.object({
  firstName: z.string().trim().min(1, "A first name is required.").max(80),
  lastName: z.string().trim().min(1, "A last name is required.").max(80),
  memberId: z.string().trim().min(1, "A member ID is required.").max(40),
  role: z.enum(ROLES, "Choose a role."),
  officeKey: z.string().trim().default(""),
  phone: z.string().trim().max(40).default(""),
});
const memberInput = detailsInput.extend({ email: emailInput });

function parsed<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const errors = Object.fromEntries(result.error.issues.map((i) => [String(i.path[0] ?? "email"), i.message]));
  throw new ListingError("Check what is marked in red.", errors);
}

/** The office an agent, or brokerage staff, is being put in. It must exist and be active: nobody active is in an inactive office. */
async function officeFor(tx: Tx, officeKey: string): Promise<string> {
  const [found] = isKey(officeKey) ? await tx.select().from(office).where(eq(office.OfficeKey, officeKey)) : [];
  if (!found) throw new ListingError("Check what is marked in red.", { officeKey: "Choose their office. An agent, and brokerage staff, belong to one." });
  if (found.OfficeStatus !== "Active") {
    throw new ListingError("Check what is marked in red.", { officeKey: `${found.OfficeName} is inactive. Choose an active office.` });
  }
  return found.OfficeKey;
}

/**
 * Someone must always be able to manage staff, or no one could ever grant a
 * capability again. Called inside the authority turn, before an active holder
 * of "Manage staff" loses it, is suspended, or is made an agent.
 */
async function keepOneAdministrator(tx: Tx, target: Member, doing: string) {
  if (!can(target, "staff")) return;
  const [{ others }] = await tx
    .select({ others: sql<number>`count(*)::int` })
    .from(member)
    .where(
      sql`${member.OsmlsRole} = 'staff' and ${member.MemberStatus} = 'Active' and 'staff' = any(${member.OsmlsCapabilities}) and ${member.MemberKey} <> ${target.MemberKey}`,
    );
  if (others === 0) throw new ListingError(`This is the last active account that can manage staff, so it cannot be ${doing}.`);
}

function translateDuplicate(err: unknown): never {
  const duplicate = duplicateOf(err);
  if (duplicate === "email") throw new ListingError("Check what is marked in red.", { email: "Another member already has that email address." });
  if (duplicate === "memberId") throw new ListingError("Check what is marked in red.", { memberId: "Another member already has that member ID." });
  throw err;
}

/** For a database refusal of a duplicate, which field it was. */
function duplicateOf(err: unknown): "email" | "memberId" | null {
  const cause = (err as { cause?: { code?: string; constraint?: string } }).cause ?? (err as { code?: string; constraint?: string });
  if (cause?.code !== "23505") return null;
  return /MlsId/i.test(cause.constraint ?? "") ? "memberId" : "email";
}

export type PasswordLink = {
  /** Where the link was emailed, or null if email is off and it must be passed on by hand. */
  emailedTo: string | null;
  /** Set only when it was not emailed: shown once to the staff member. */
  link: string | null;
};

/**
 * Makes a one-time link for a member to set their password, ending any earlier
 * one, and emails it. With email off, the link comes back to be passed on.
 *
 * Making the link is one protected step per member, taken in the same turn as
 * every change to anyone's status, role, or capabilities: the member's row is locked,
 * their identity is read as it is at that moment, the earlier link is ended, and
 * the new one is stored, before anything else may issue a link for them or
 * change their email. So a link is always for the address the member has when
 * it is made, and only the newest link works. The email is sent after that
 * step, to the address read inside it.
 *
 * `inside` runs within the step, for a check or a record that must go with it.
 */
async function issuePasswordLink(
  memberKey: string,
  why: "welcome" | "reset" | "forgotten",
  inside?: (tx: Tx, target: Member) => Promise<void>,
): Promise<PasswordLink> {
  let link = "";
  const target = await db.transaction(async (tx) => {
    // The authority turn first, then the member's row, as everywhere else. Without
    // the turn, a link asked for while a revocation was under way could pass its
    // check on what the acting member held before, and be made after they held nothing.
    await takeAuthorityTurn(tx);
    const [row] = await tx.select().from(member).where(eq(member.MemberKey, memberKey)).for("update");
    if (!row) throw notFound();
    await inside?.(tx, row);
    link = await replacePasswordLink(tx, row.OsmlsUserId);
    return row;
  });
  if (!mailEnabled()) return { emailedTo: null, link };
  try {
    await sendMail({
      to: target.MemberEmail,
      subject: why === "welcome" ? "Set your OSMLS password" : "Reset your OSMLS password",
      text: [
        why === "welcome"
          ? `${target.MemberFullName}, an OSMLS account has been made for you. Choose your password here:`
          : why === "reset"
            ? `${target.MemberFullName}, MLS staff sent you this link to choose a new OSMLS password:`
            : `${target.MemberFullName}, you can choose a new OSMLS password here:`,
        "",
        link,
        "",
        why === "forgotten"
          ? `The link works once, for ${PASSWORD_LINK_HOURS} hours. It was asked for with "Forgot password?" on the sign-in page. If that was not you, ignore this email: your password has not changed.`
          : `The link works once, for ${PASSWORD_LINK_HOURS} hours. If you were not expecting it, ignore this email and tell MLS staff.`,
      ].join("\n"),
    });
  } catch (err) {
    if (!(err instanceof MailError)) throw err;
    // Whether or not it was delivered, staff are handed the link to pass on.
    return { emailedTo: null, link };
  }
  return { emailedTo: target.MemberEmail, link: null };
}

/**
 * Ends whatever password link a sign-in account has, stores a new one, and gives
 * its address. It is stored here, the way the sign-in library looks for it
 * (src/lib/auth.ts, "hashed"), and not by calling the library, which would use a
 * second connection while this transaction holds one: enough people asking at
 * once could then take every connection and wait for each other for ever.
 */
/** What a link is kept under: its hash, as the sign-in library keeps it (src/lib/auth.ts, "hashed"). */
const linkIdentifier = (token: string) => createHash("sha256").update(`reset-password:${token}`).digest("base64url");

async function replacePasswordLink(tx: Tx, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const identifier = linkIdentifier(token);
  await tx.delete(verification).where(eq(verification.value, userId));
  await tx.insert(verification).values({
    id: randomUUID(),
    value: userId,
    identifier,
    expiresAt: new Date(Date.now() + PASSWORD_LINK_HOURS * 60 * 60 * 1000),
  });
  // On a locked-down account a link is only ever made by staff, or by the operator (a member cannot ask for one:
  // sendForgottenPasswordLink). So this one, and no earlier one, is the link that may end the lock-down.
  await tx.update(accountSecurity).set({ RecoveryLink: identifier, ModificationTimestamp: new Date() }).where(and(eq(accountSecurity.UserId, userId), eq(accountSecurity.LockedDown, true)));
  return `${appUrl()}/set-password/${token}`;
}

/** Thrown to leave things as they are when a link that was asked for is not to be made. */
class NoLink extends Error {}

/**
 * "Forgot password?": emails a link to whoever signs in with this address, if
 * they are an active member and have not had too many within the hour. It gives
 * no answer, so that nothing can be told to whoever asked: the page says the
 * same, at the same moment, whatever happens here. A suspended member is sent
 * nothing, and no link changes anyone's status.
 */
export async function sendForgottenPasswordLink(input: unknown, options: { now?: Date } = {}): Promise<void> {
  const hourAgo = new Date((options.now ?? new Date()).getTime() - 60 * 60 * 1000);
  if (!mailEnabled() || typeof input !== "string") return;
  const email = input.trim().toLowerCase();
  const [found] = await db.select({ key: member.MemberKey }).from(member).where(and(eq(member.MemberEmail, email), eq(member.MemberStatus, "Active")));
  if (!found) return;
  try {
    const { emailedTo } = await issuePasswordLink(found.key, "forgotten", async (tx, target) => {
      // Read again in the turn: they may have been suspended, or have changed their address, since.
      if (target.MemberStatus !== "Active" || target.MemberEmail !== email) throw new NoLink();
      // A locked-down account is not let back in by its mailbox alone, which may be in the same hands as its
      // password was. Staff send the link, once they are satisfied of who they are dealing with. Whoever asked
      // here is told nothing different.
      const [security] = await tx.select({ locked: accountSecurity.LockedDown }).from(accountSecurity).where(eq(accountSecurity.UserId, target.OsmlsUserId));
      if (security?.locked) throw new NoLink();
      const [{ sent }] = await tx
        .select({ sent: sql<number>`count(*)::int` })
        .from(historyTransactional)
        .where(
          and(
            eq(historyTransactional.ResourceRecordKey, target.MemberKey),
            eq(historyTransactional.ChangeType, "Password Link Requested"),
            gt(historyTransactional.ModificationTimestamp, hourAgo),
          ),
        );
      if (sent >= FORGOTTEN_LINKS_PER_HOUR) throw new NoLink();
      await record(tx, target, target, [{ field: "Password", previous: null, next: null, type: "Password Link Requested", reason: "Asked for on the sign-in page, by someone not signed in." }]);
    });
    // For the operator, with nothing about whom. The link itself is never written down.
    if (!emailedTo) console.error(JSON.stringify({ level: "error", event: "password-link-not-emailed", at: new Date().toISOString() }));
  } catch (err) {
    if (!(err instanceof NoLink)) throw err;
  }
}

/**
 * Gives an administrator who cannot get in a new way to: for the operator's
 * command (scripts/restore-administrator.ts), and nothing a browser can reach.
 * The link is handed back and never emailed.
 *
 * Whatever could get into the account before stops working: its password, its
 * sessions, and any link. It restores only someone who is an administrator now,
 * that is, active staff who can manage staff. It makes no one an administrator
 * and reinstates no one.
 */
export async function restoreAdministrator(input: unknown): Promise<{ member: Member; link: string }> {
  const email = typeof input === "string" ? input.trim().toLowerCase() : "";
  return db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const [target] = await tx.select().from(member).where(eq(member.MemberEmail, email)).for("update");
    if (!target || !can(target, "staff")) {
      const all = await tx.select().from(member).where(eq(member.OsmlsRole, "staff")).orderBy(asc(member.MemberEmail));
      const listed = all.filter((m) => can(m, "staff")).map((m) => `  ${m.MemberEmail} (${m.MemberFullName})`);
      const why = !email
        ? "Say whose access to restore, with --email."
        : !target
          ? `No member signs in with ${email}.`
          : target.MemberStatus !== "Active"
            ? `${target.MemberFullName} is suspended, and this reinstates no one. An administrator can, under Members.`
            : `${target.MemberFullName} is not an administrator. An administrator can send them a password link, under Members.`;
      throw new ListingError([why, "The administrators are:", ...listed].join("\n"));
    }
    const link = await replacePasswordLink(tx, target.OsmlsUserId);
    await tx.delete(session).where(eq(session.userId, target.OsmlsUserId));
    await tx.delete(account).where(eq(account.userId, target.OsmlsUserId));
    await tx.delete(signInAttempt).where(eq(signInAttempt.Email, email));
    // Their second step goes too: whoever runs this is on the server itself, and an administrator who has lost
    // their authenticator has nobody else to reset it. Where the MLS asks one of staff, they set one up on the way in.
    await tx.delete(twoFactor).where(eq(twoFactor.userId, target.OsmlsUserId));
    await tx.delete(passkey).where(eq(passkey.userId, target.OsmlsUserId));
    await tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, target.OsmlsUserId));
    await tx
      .update(accountSecurity)
      .set({ SecondStepSetupPending: false, SecondStepSetupLink: null, SecondStepSetupLinkExpires: null, ModificationTimestamp: new Date() })
      .where(eq(accountSecurity.UserId, target.OsmlsUserId));
    await record(tx, target, target, [{ field: "Password", previous: null, next: null, type: "Access Restored", reason: "By the operator's command, on the server." }]);
    return { member: target, link };
  });
}

/**
 * Makes the first member of a new installation: a staff account that holds every
 * capability, with a one-time link to set its password. The link is always
 * handed back and never emailed, since email may not be set up yet.
 *
 * This is the one way to become an administrator without being made one by
 * another, so it works only while there is no member of any kind. It is for the
 * operator's command (scripts/create-administrator.ts): nothing a browser can
 * reach calls it.
 */
export async function createFirstAdministrator(input: unknown): Promise<{ member: Member; link: string }> {
  const v = parsed(memberInput.omit({ role: true, officeKey: true }), input);
  const name = `${v.firstName} ${v.lastName}`;
  return db.transaction(async (tx) => {
    // In the turn every change of authority takes, so that of two run at once only one finds nobody here.
    await takeAuthorityTurn(tx);
    const [someone] = await tx.select({ key: member.MemberKey }).from(member).limit(1);
    if (someone) throw new ListingError("This installation already has members, so the first administrator has been made. An administrator who can sign in adds others under Members.");
    const [identity] = await tx.insert(user).values({ id: randomUUID(), name, email: v.email }).returning();
    const [row] = await tx
      .insert(member)
      .values({
        MemberMlsId: v.memberId, MemberFirstName: v.firstName, MemberLastName: v.lastName, MemberFullName: name, MemberEmail: v.email, MemberDirectPhone: v.phone || null,
        OfficeKey: null, OsmlsRole: "staff", OsmlsCapabilities: [...CAPABILITIES], OsmlsUserId: identity.id,
      })
      .returning();
    await record(tx, row, row, [{ field: "MemberStatus", previous: null, next: "Active", type: "First Administrator", reason: "Made by the operator's command when the installation was set up." }]);
    // Before anything is committed, so that there is never an administrator no one was given a way in to.
    return { member: row, link: await replacePasswordLink(tx, identity.id) };
  });
}

/** Adds a member and sends them a link to set their password. */
export async function createMember(actor: Member | null, input: unknown): Promise<{ member: Member; passwordLink: PasswordLink }> {
  if (!canSeeMembers(actor)) throw notFound();
  const v = parsed(memberInput, input);
  const name = `${v.firstName} ${v.lastName}`;
  let created: Member;
  try {
    created = await db.transaction(async (tx) => {
      await takeAuthorityTurn(tx);
      // A new staff account starts with no capabilities; "Manage staff" grants them afterwards.
      const by = await actingStaff(tx, actor, capabilityOver({ OsmlsRole: v.role }));
      const officeKey = inAnOffice(v.role) ? await officeFor(tx, v.officeKey) : null;
      // The sign-in identity and the member record are made together or not at all.
      const [identity] = await tx.insert(user).values({ id: randomUUID(), name, email: v.email }).returning();
      const [row] = await tx
        .insert(member)
        .values({
          MemberMlsId: v.memberId,
          MemberFirstName: v.firstName,
          MemberLastName: v.lastName,
          MemberFullName: name,
          MemberEmail: v.email,
          MemberDirectPhone: v.phone || null,
          OfficeKey: officeKey,
          OsmlsRole: v.role,
          OsmlsUserId: identity.id,
        })
        .returning();
      await record(tx, by, row, [{ field: "MemberStatus", previous: null, next: "Active", type: "New Member" }]);
      return row;
    });
  } catch (err) {
    translateDuplicate(err);
  }
  return { member: created, passwordLink: await issuePasswordLink(created.MemberKey, "welcome") };
}

export type MemberFilters = { q?: string; role?: string; status?: string; office?: string };

/** Members for the administration list, narrowed by whatever was asked for. Null for anyone who may not administer. */
export async function listMembers(actor: Member | null, filters: MemberFilters = {}) {
  if (!canSeeMembers(actor)) return null;
  const q = filters.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const rows = await db
    .select({ member, officeName: office.OfficeName, marked: user.twoFactorEnabled, proved: twoFactor.verified, held: sql<boolean>`exists (select 1 from ${passkey} where ${passkey.userId} = ${user.id})` })
    .from(member)
    .innerJoin(user, eq(user.id, member.OsmlsUserId))
    .leftJoin(twoFactor, eq(twoFactor.userId, member.OsmlsUserId))
    .leftJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .where(
      and(
        like ? or(ilike(member.MemberFullName, like), ilike(member.MemberEmail, like), ilike(member.MemberMlsId, like)) : undefined,
        (ROLES as readonly string[]).includes(filters.role ?? "") ? eq(member.OsmlsRole, filters.role!) : undefined,
        (MEMBER_STATUSES as readonly string[]).includes(filters.status ?? "") ? eq(member.MemberStatus, filters.status!) : undefined,
        isKey(filters.office) ? eq(member.OfficeKey, filters.office) : undefined,
      ),
    )
    .orderBy(asc(member.MemberLastName), asc(member.MemberFirstName));
  // Whether an account has a second step is part of its security, shown to whoever may act on that account: null for the rest.
  // `passkey`: face or fingerprint sign-in, which stands as a second step where one is asked.
  return rows.map(({ marked, proved, held, ...row }) => {
    const may = can(actor, capabilityOver(row.member));
    return { ...row, secondStep: may ? marked === true && proved === true : null, passkey: may ? held === true : null };
  });
}

/** A member's administrative change record, newest first. Null for anyone who may not administer. */
export async function getMemberHistory(actor: Member | null, key: unknown) {
  if (!canSeeMembers(actor) || !isKey(key)) return null;
  const by = member;
  return db
    .select({ entry: historyTransactional, changedByName: by.MemberFullName })
    .from(historyTransactional)
    .innerJoin(by, eq(by.MemberKey, historyTransactional.ChangedByMemberKey))
    .where(and(eq(historyTransactional.ResourceName, "Member"), eq(historyTransactional.ResourceRecordKey, key)))
    .orderBy(desc(historyTransactional.OsmlsSequence));
}

const DETAIL_FIELDS = {
  MemberFirstName: "firstName",
  MemberLastName: "lastName",
  MemberMlsId: "memberId",
  MemberDirectPhone: "phone",
} as const;

/**
 * Changes a member's name, member ID, phone, and role. A role change sets the
 * office with it: an agent needs one, and MLS staff have none. An agent's
 * office is otherwise left alone here, and listings keep the office recorded
 * on them whatever happens to their agent.
 */
export async function updateMember(actor: Member | null, key: unknown, input: unknown): Promise<void> {
  if (!canSeeMembers(actor) || !isKey(key)) throw notFound();
  const v = parsed(detailsInput, input);
  try {
    await db.transaction(async (tx) => {
      await takeAuthorityTurn(tx);
      const [target] = await tx.select().from(member).where(eq(member.MemberKey, key)).for("update");
      if (!target) throw notFound();
      // Making someone MLS staff, or MLS staff something else, is managing staff whichever they are now.
      // Between agent and brokerage staff it is managing members.
      const toOrFromStaff = v.role !== target.OsmlsRole && (v.role === "staff" || target.OsmlsRole === "staff");
      const by = toOrFromStaff ? await actingStaff(tx, actor, "staff") : await actingOver(tx, actor, target);
      const changes: Change[] = [];
      const values: Partial<typeof member.$inferInsert> = {};
      for (const column of Object.keys(DETAIL_FIELDS) as (keyof typeof DETAIL_FIELDS)[]) {
        const next = v[DETAIL_FIELDS[column]] || null;
        if (next === target[column]) continue;
        changes.push({ field: column, previous: target[column], next, type: "Member Change" });
        Object.assign(values, { [column]: next });
      }
      if (values.MemberFirstName !== undefined || values.MemberLastName !== undefined) {
        values.MemberFullName = `${v.firstName} ${v.lastName}`;
      }
      if (v.role !== target.OsmlsRole) {
        if (target.MemberKey === by.MemberKey) throw new ListingError("You cannot change your own role.", { role: "You cannot change your own role." });
        if (v.role !== "staff") await keepOneAdministrator(tx, target, v.role === "agent" ? "made an agent" : "made brokerage staff");
        // Between agent and brokerage staff, the office stays as it is. Changing it is a move, which has
        // its own action: that one ends the positions held in a brokerage being left, and records why.
        const staysPut = inAnOffice(v.role) && inAnOffice(target.OsmlsRole) && target.OfficeKey != null;
        if (staysPut && v.officeKey && v.officeKey !== target.OfficeKey) {
          const message = "Their office stays the same when their role changes. To change their office, move them, below.";
          throw new ListingError(message, { officeKey: message });
        }
        const officeKey = staysPut ? target.OfficeKey : inAnOffice(v.role) ? await officeFor(tx, v.officeKey) : null;
        changes.push({ field: "OsmlsRole", previous: target.OsmlsRole, next: v.role, type: "Role Change" });
        if (officeKey !== target.OfficeKey) changes.push({ field: "OfficeKey", previous: target.OfficeKey, next: officeKey, type: "Role Change" });
        Object.assign(values, { OsmlsRole: v.role, OfficeKey: officeKey });
        // A position this kind of member may not hold ends with the change. MLS staff hold none.
        await endPositionsNoLongerHeld(tx, by, target.MemberKey, `No longer ${target.OsmlsRole === "agent" ? "an agent" : "brokerage staff"}.`, mayStillHold(v.role));
        // Someone no longer an agent has no listings to be assisted with. MLS staff are part of no appointment at all.
        if (target.OsmlsRole === "agent") await endAssistantsInvolving(tx, by, target.MemberKey, "No longer an agent.", v.role === "staff" ? undefined : "as agent");
        else if (v.role === "staff") await endAssistantsInvolving(tx, by, target.MemberKey, "Now MLS staff.");
        // An agent holds no capabilities, so none are waiting if they are made staff again.
        if (target.OsmlsCapabilities.length > 0) {
          changes.push({ field: "OsmlsCapabilities", previous: capabilityText(target.OsmlsCapabilities), next: null, type: "Role Change" });
          values.OsmlsCapabilities = [];
        }
      }
      if (changes.length === 0) return;
      await tx.update(member).set({ ...values, ModificationTimestamp: new Date() }).where(eq(member.MemberKey, key));
      if (values.MemberFullName) await tx.update(user).set({ name: values.MemberFullName, updatedAt: new Date() }).where(eq(user.id, target.OsmlsUserId));
      await record(tx, by, target, changes);
    });
  } catch (err) {
    translateDuplicate(err);
  }
}

/**
 * Changes the address a member signs in with. The member record and the
 * sign-in identity change together or not at all, and any password link
 * already sent stops working: it went to the old address.
 */
export async function changeMemberEmail(actor: Member | null, key: unknown, input: unknown): Promise<void> {
  if (!canSeeMembers(actor) || !isKey(key)) throw notFound();
  const email = parsed(emailInput, typeof input === "string" ? input.trim() : input);
  try {
    await db.transaction(async (tx) => {
      await takeAuthorityTurn(tx);
      const [target] = await tx.select().from(member).where(eq(member.MemberKey, key)).for("update");
      if (!target) throw notFound();
      const by = await actingOver(tx, actor, target);
      if (target.MemberEmail === email) return;
      await tx.update(user).set({ email, updatedAt: new Date() }).where(eq(user.id, target.OsmlsUserId));
      await tx.update(member).set({ MemberEmail: email, ModificationTimestamp: new Date() }).where(eq(member.MemberKey, key));
      await tx.delete(verification).where(eq(verification.value, target.OsmlsUserId));
      await endSetUpLink(tx, target.OsmlsUserId);
      await record(tx, by, target, [{ field: "MemberEmail", previous: target.MemberEmail, next: email, type: "Email Change" }]);
    });
  } catch (err) {
    translateDuplicate(err);
  }
}

/**
 * Sends a member a new link to set their password. It is always a new link,
 * and it ends any earlier one. The link itself is never recorded.
 */
export async function sendPasswordLink(actor: Member | null, key: unknown): Promise<PasswordLink> {
  if (!canSeeMembers(actor) || !isKey(key)) throw notFound();
  return issuePasswordLink(key, "reset", async (tx, target) => {
    // The target's row is locked here, so its role cannot change under this check.
    const by = await actingOver(tx, actor, target);
    await record(tx, by, target, [{ field: "Password", previous: null, next: null, type: "Password Link Sent" }]);
  });
}

export async function getMemberForAdmin(actor: Member | null, key: unknown) {
  if (!canSeeMembers(actor) || !isKey(key)) return null;
  const [row] = await db
    .select({ member, officeName: office.OfficeName })
    .from(member)
    .leftJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .where(eq(member.MemberKey, key));
  return row ?? null;
}

export const listOffices = () => db.select().from(office).orderBy(asc(office.OfficeName));

/** How an agent is offered, and shown, where a sale names the buyer's agent: the member ID at the end is what is read back. */
export const agentChoice = (a: { MemberFullName: string; OfficeName: string | null; MemberMlsId: string }) =>
  `${a.MemberFullName}${a.OfficeName ? `, ${a.OfficeName}` : ""} (${a.MemberMlsId})`;

/** The buyer's agent of a sale, where they are an agent of this MLS, as the entry form shows them: named as recorded at the sale. */
export async function buyerAgentChoice(listing: Pick<Property, "BuyerAgentKey" | "BuyerAgentFullName" | "BuyerOfficeName">): Promise<string | null> {
  if (!listing.BuyerAgentKey) return null;
  const [agent] = await db.select({ MemberMlsId: member.MemberMlsId }).from(member).where(eq(member.MemberKey, listing.BuyerAgentKey));
  return agent ? agentChoice({ MemberFullName: listing.BuyerAgentFullName ?? "", OfficeName: listing.BuyerOfficeName, MemberMlsId: agent.MemberMlsId }) : null;
}

/** Active agents, for naming the buyer's agent in a sale. Any signed-in member may see who the agents of the MLS are. */
export async function listAgentChoices(): Promise<string[]> {
  const rows = await db
    .select({ MemberFullName: member.MemberFullName, OfficeName: office.OfficeName, MemberMlsId: member.MemberMlsId })
    .from(member)
    .leftJoin(office, eq(office.OfficeKey, member.OfficeKey))
    .where(and(eq(member.OsmlsRole, "agent"), eq(member.MemberStatus, "Active")))
    .orderBy(asc(member.MemberLastName), asc(member.MemberFirstName));
  return rows.map(agentChoice);
}

/**
 * Suspends or reinstates a member, with a reason. Taken in turn with every
 * other status or role change, and checked again inside that turn: the acting
 * member must still be active staff, may not act on themself, and may not
 * leave the MLS without an active staff account.
 */
export async function setMemberStatus(actor: Member | null, key: unknown, status: "Active" | "Inactive", reason: unknown): Promise<void> {
  if (!canSeeMembers(actor) || !isKey(key)) throw notFound();
  const why = checkedReason(reason);
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const [target] = await tx.select().from(member).where(eq(member.MemberKey, key)).for("update");
    if (!target) throw notFound();
    const by = await actingOver(tx, actor, target);
    if (target.MemberKey === by.MemberKey) throw new ListingError("You cannot suspend or reinstate your own account.");
    if (target.MemberStatus === status) return;
    if (status === "Inactive") await keepOneAdministrator(tx, target, "suspended");
    if (status === "Active" && inAnOffice(target.OsmlsRole)) {
      // Read inside the turn, which a deactivation of the office also takes.
      const [theirs] = target.OfficeKey ? await tx.select().from(office).where(eq(office.OfficeKey, target.OfficeKey)) : [];
      if (!theirs || theirs.OfficeStatus !== "Active") {
        throw new ListingError(
          `${theirs?.OfficeName ?? "Their office"} is inactive, so they cannot be reinstated there. Move them to an active office first, or reactivate that office.`,
        );
      }
    }
    if (status === "Inactive") return suspendIn(tx, by, target, why);
    await tx.update(member).set({ MemberStatus: status, ModificationTimestamp: new Date() }).where(eq(member.MemberKey, key));
    await record(tx, by, target, [{ field: "MemberStatus", previous: target.MemberStatus, next: status, type: "Reinstated", reason: why }]);
  });
}

/**
 * Moves an agent to another office, with a reason. A suspended agent can be
 * moved too, so that they can then be reinstated. Their listings keep the
 * office recorded on them, and the agent stays their listing agent. What the
 * old office's membership let them see of colleagues' listings goes at once,
 * and the new office's comes, because every request reads the member afresh.
 */
export async function moveMember(actor: Member | null, key: unknown, officeKey: unknown, reason: unknown): Promise<void> {
  if (!can(actor, "members") || !isKey(key)) throw notFound();
  const why = checkedReason(reason);
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await actingStaff(tx, actor, "members");
    const [target] = await tx.select().from(member).where(eq(member.MemberKey, key)).for("update");
    if (!target) throw notFound();
    if (!inAnOffice(target.OsmlsRole)) throw new ListingError("MLS staff have no office.");
    const [destination] = isKey(officeKey) ? await tx.select().from(office).where(eq(office.OfficeKey, officeKey)) : [];
    if (!destination) throw new ListingError("Choose an office from the list.", { officeKey: "Choose an office from the list." });
    if (destination.OfficeStatus !== "Active") {
      const message = `${destination.OfficeName} is inactive. Choose an active office.`;
      throw new ListingError(message, { officeKey: message });
    }
    if (destination.OfficeKey === target.OfficeKey) return;
    await moveMemberIn(tx, by, target, destination, why);
  });
}

/**
 * The move itself, inside a change already under way and already allowed: the
 * member's office, what leaving a brokerage ends, and the record. Used by a
 * move made by itself and by the closing of an office (office-closing.ts).
 */
export async function moveMemberIn(tx: Tx, by: Member, target: Member, destination: typeof office.$inferSelect, why: string): Promise<void> {
  // Leaving a brokerage ends every position held in it. Between two offices of one brokerage, they are kept.
  const [origin] = target.OfficeKey ? await tx.select().from(office).where(eq(office.OfficeKey, target.OfficeKey)) : [];
  if (origin && origin.OsmlsBrokerageKey !== destination.OsmlsBrokerageKey) {
    await endPositionsNoLongerHeld(tx, by, target.MemberKey, `Left the brokerage. ${why}`);
    await endAssistantsInvolving(tx, by, target.MemberKey, `Left the brokerage. ${why}`);
  }
  await tx.update(member).set({ OfficeKey: destination.OfficeKey, ModificationTimestamp: new Date() }).where(eq(member.MemberKey, target.MemberKey));
  await record(tx, by, target, [{ field: "OfficeKey", previous: target.OfficeKey, next: destination.OfficeKey, type: "Office Move", reason: why }]);
}

/** A suspension itself, inside a change already under way and already allowed: what it ends, the status, and the record. */
export async function suspendIn(tx: Tx, by: Member, target: Member, why: string): Promise<void> {
  // A suspension ends every appointment they are part of, as agent or as assistant. They are made again after a reinstatement.
  await endAssistantsInvolving(tx, by, target.MemberKey, `Suspended. ${why}`);
  await tx.update(member).set({ MemberStatus: "Inactive", ModificationTimestamp: new Date() }).where(eq(member.MemberKey, target.MemberKey));
  await record(tx, by, target, [{ field: "MemberStatus", previous: target.MemberStatus, next: "Inactive", type: "Suspended", reason: why }]);
}

const capabilityText = (held: readonly string[]) => CAPABILITIES.filter((c) => held.includes(c)).join(", ") || null;

/**
 * Sets which capabilities a staff account holds, with a reason. Only a holder
 * of "Manage staff" may, read again inside the authority turn. They may change
 * their own, including giving up "Manage staff", as long as another active
 * account still holds it.
 */
export async function setCapabilities(actor: Member | null, key: unknown, capabilities: unknown, reason: unknown): Promise<void> {
  if (!can(actor, "staff") || !isKey(key)) throw notFound();
  const asked = Array.isArray(capabilities) ? capabilities : [];
  if (!asked.every((c): c is Capability => (CAPABILITIES as readonly unknown[]).includes(c))) throw new ListingError("Choose from the capabilities listed.");
  const next = CAPABILITIES.filter((c) => asked.includes(c));
  const why = checkedReason(reason);
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const by = await actingStaff(tx, actor, "staff");
    const [target] = await tx.select().from(member).where(eq(member.MemberKey, key)).for("update");
    if (!target) throw notFound();
    if (target.OsmlsRole !== "staff") throw new ListingError("Only MLS staff hold capabilities.");
    if (capabilityText(target.OsmlsCapabilities) === capabilityText(next)) return;
    if (!next.includes("staff")) await keepOneAdministrator(tx, target, "left without it");
    await tx.update(member).set({ OsmlsCapabilities: next, ModificationTimestamp: new Date() }).where(eq(member.MemberKey, key));
    await record(tx, by, target, [
      { field: "OsmlsCapabilities", previous: capabilityText(target.OsmlsCapabilities), next: capabilityText(next), type: "Capabilities Change", reason: why },
    ]);
  });
}

/**
 * Sets a password with a one-time link. The sign-in library checks the link,
 * spends it, and ends the member's other sessions. Every refusal reads alike.
 */
export async function setPasswordWithLink(token: unknown, password: unknown, from?: Source): Promise<void> {
  const refused = new ListingError("This link does not work. It may have been used, replaced, or expired. Ask for a new one with “Forgot password?” on the sign-in page.");
  // What is wrong with the password is said first, link or no link: it says nothing about the link.
  const general = passwordProblem(password);
  if (general) throw new ListingError(general, { password: general });
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw refused;
  // The same rules as where a member changes their own, so the ones that need to know whose password it
  // is are applied here too. Looking the link up does not spend it.
  const held = await (await auth.$context).internalAdapter.findVerificationValue(`reset-password:${token}`);
  if (!held || held.expiresAt < new Date()) throw refused;
  const [whose] = await db.select({ email: user.email, name: member.MemberFullName }).from(user).leftJoin(member, eq(member.OsmlsUserId, user.id)).where(eq(user.id, held.value));
  const own = passwordProblem(password, { email: whose?.email, name: whose?.name });
  if (own) throw new ListingError(own, { password: own });
  try {
    await auth.api.resetPassword({ body: { newPassword: asStored(password as string), token } });
  } catch {
    throw refused;
  }
  // A lock-down ends here and nowhere else, and only for the link staff sent to end it. A link from before the
  // lock-down that was already being used when the account was locked can still finish setting a password; it
  // ends nothing, and that password signs in nowhere while the lock-down stands (src/lib/sign-in.ts).
  await db
    .update(accountSecurity)
    .set({ LockedDown: false, RecoveryLink: null, ModificationTimestamp: new Date() })
    .where(and(eq(accountSecurity.UserId, held.value), eq(accountSecurity.LockedDown, true), eq(accountSecurity.RecoveryLink, linkIdentifier(token))));
  await recordAccountEvent(db, { userId: held.value, kind: "Password set by link", from });
}

/**
 * Forgets every device an account trusted, so that each is asked for a code at its next sign-in. The
 * sign-in library keeps a trusted device, like a password link and a sign-in half done, as a row that
 * names the account, under a hash that says nothing of which it is: so all of an account's rows go
 * together. Whatever was half done is begun again, and an unused password link has to be sent again.
 * It is done when the account's password changes, when its authenticator is replaced or reset, when
 * it is locked down, and when its owner asks.
 */
export const forgetTrustedDevices = (on: Tx | typeof db, userId: string) => on.delete(verification).where(eq(verification.value, userId));

/** What a link to set up a second step is kept under: its hash. The link itself is nowhere. */
export const setUpLinkIdentifier = (token: string) => createHash("sha256").update(`second-step-set-up:${token}`).digest("base64url");

export type SetUpLink = { emailedTo: string | null; link: string | null };

/**
 * Ends a link to set up a second step that has been sent and not used, as a password link is ended: when
 * the address it went to is no longer the member's, and when their account is locked down. The account
 * stays as it was, waiting to be set up; staff send a new link when they are sure of who they are dealing with.
 */
const endSetUpLink = (tx: Tx, userId: string) =>
  tx.update(accountSecurity).set({ SecondStepSetupLink: null, SecondStepSetupLinkExpires: null, ModificationTimestamp: new Date() }).where(eq(accountSecurity.UserId, userId));

/**
 * For a member who has lost their authenticator and their recovery codes. Staff, having confirmed
 * who they are dealing with, reset the second step:
 *
 * - the old authenticator and every old recovery code stop working, and every session ends;
 * - from then on the account's password alone signs in nowhere;
 * - a link is sent to the address the member signs in with, and works once, for as long as a
 *   password link does. With that link AND their password they are let in, only as far as setting
 *   a new authenticator up (signInWithSetUpLink, src/lib/second-step.ts).
 *
 * So neither the old password alone nor the mailbox alone can put a new phone on the account.
 * Someone holding both can: that is who staff's check of identity is there to tell from the member,
 * and OSMLS cannot make that check for them.
 *
 * The same staff may do it as may do anything else to that account, and nobody resets their own.
 */
export async function resetSecondStep(actor: Member | null, key: unknown, reason: unknown, confirmed: unknown, from?: Source): Promise<SetUpLink> {
  if (!canSeeMembers(actor) || !isKey(key)) throw notFound();
  const why = checkedReason(reason);
  if (confirmed !== "yes") throw new ListingError("Confirm that you have checked who you are dealing with.", { confirmed: "Tick this to go on." });
  const token = randomBytes(32).toString("base64url");
  const target = await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const [row] = await tx.select().from(member).where(eq(member.MemberKey, key)).for("update");
    if (!row) throw notFound();
    const by = await actingOver(tx, actor, row);
    if (row.MemberKey === by.MemberKey) throw new ListingError("You cannot reset your own second step. Another member of staff can.");
    const [has] = await tx
      .select({ marked: user.twoFactorEnabled, pending: accountSecurity.SecondStepSetupPending })
      .from(user)
      .leftJoin(accountSecurity, eq(accountSecurity.UserId, user.id))
      .where(eq(user.id, row.OsmlsUserId));
    // A passkey is a second step to reset only where it is standing in for one: this MLS asks a second step of them.
    // Anywhere else their password signs them in, and a passkey is removed by itself (removePasskeysByStaff).
    const held = await tx.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, row.OsmlsUserId));
    const passkeyStandsIn = held.length > 0 && secondStepAskedOf(row, await latestSignInSettings(tx));
    if (!has?.marked && !has?.pending && !passkeyStandsIn) throw new ListingError("They have no second step to reset.");
    await tx.delete(session).where(eq(session.userId, row.OsmlsUserId));
    await forgetTrustedDevices(tx, row.OsmlsUserId);
    // The secret and the codes go. The library's mark on the account stays, so that until the link is used
    // sign-in asks this account for a code that nothing can give.
    await tx.delete(twoFactor).where(eq(twoFactor.userId, row.OsmlsUserId));
    // Their passkeys go with it: a phone that is lost, or in the wrong hands, may hold one.
    await tx.delete(passkey).where(eq(passkey.userId, row.OsmlsUserId));
    await tx.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, row.OsmlsUserId));
    const waiting = { SecondStepSetupPending: true, SecondStepSetupLink: setUpLinkIdentifier(token), SecondStepSetupLinkExpires: new Date(Date.now() + PASSWORD_LINK_HOURS * 60 * 60 * 1000) };
    await tx
      .insert(accountSecurity)
      .values({ UserId: row.OsmlsUserId, ...waiting })
      .onConflictDoUpdate({ target: accountSecurity.UserId, set: { ...waiting, ModificationTimestamp: new Date() } });
    await record(tx, by, row, [{ field: "SecondStep", previous: null, next: null, type: "Second Step Reset", reason: why }]);
    await recordAccountEvent(tx, { userId: row.OsmlsUserId, kind: "Second step reset by staff", by, from });
    return row;
  });
  const link = `${appUrl()}/second-step/set-up/${token}`;
  if (!mailEnabled()) return { emailedTo: null, link };
  try {
    await sendMail({
      to: target.MemberEmail,
      subject: "Set up two-step sign-in for OSMLS again",
      text: [
        `${target.MemberFullName}, MLS staff have reset the second step of your OSMLS sign-in. Your old authenticator and recovery codes no longer work.`,
        "",
        "To set up a new authenticator, open this link and enter your password:",
        "",
        link,
        "",
        `The link works once, for ${PASSWORD_LINK_HOURS} hours. If you did not ask for this, tell MLS staff at once: someone may be trying to get into your account.`,
      ].join("\n"),
    });
  } catch (err) {
    if (!(err instanceof MailError)) throw err;
    // Whether or not it was delivered, staff are handed the link to pass on.
    return { emailedTo: null, link };
  }
  return { emailedTo: target.MemberEmail, link: null };
}

/**
 * For an account believed to be in someone else's hands. At once: every session ends, the
 * password stops working, and any link to set one stops working, so that whoever holds the
 * old password, or an old link, holds nothing. And it stays so: "Forgot password?" sends this
 * account nothing while it is locked down, since the mailbox may be in the same hands. The
 * member gets back in only by a link that staff send (sendPasswordLink), having satisfied
 * themselves of who they are dealing with; if the mailbox is in doubt too, they change the
 * sign-in address first. Using that link, and no other, is what ends the lock-down
 * (setPasswordWithLink). While it stands the account is refused everywhere, whatever
 * session or password it may somehow hold (src/lib/session.ts, src/lib/sign-in.ts).
 * Their authenticator, where they have one, is left as it is. Their passkeys are removed: one may
 * have been added by whoever had the account.
 *
 * Not the same as a password that is merely too weak for the rules, which its owner
 * replaces at their next sign-in (src/lib/sign-in.ts): there the old password is trusted to
 * reach the page that replaces it, and here it must not be.
 *
 * The same staff may do it as may do anything else to that account: "Manage staff" for a
 * staff account, "Manage members" for anyone else. Nobody locks down their own.
 */
export async function lockDownAccount(actor: Member | null, key: unknown, reason: unknown, from?: Source): Promise<void> {
  if (!canSeeMembers(actor) || !isKey(key)) throw notFound();
  const why = checkedReason(reason);
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const [target] = await tx.select().from(member).where(eq(member.MemberKey, key)).for("update");
    if (!target) throw notFound();
    const by = await actingOver(tx, actor, target);
    if (target.MemberKey === by.MemberKey) throw new ListingError("You cannot lock down your own account. Another member of staff can.");
    await tx.delete(session).where(eq(session.userId, target.OsmlsUserId));
    await tx.delete(account).where(eq(account.userId, target.OsmlsUserId));
    await tx.delete(verification).where(eq(verification.value, target.OsmlsUserId));
    // Every passkey goes: whoever had the account may have added one of their own. The member sets it up again
    // once they are back in.
    await tx.delete(passkey).where(eq(passkey.userId, target.OsmlsUserId));
    await endSetUpLink(tx, target.OsmlsUserId);
    await tx
      .insert(accountSecurity)
      .values({ UserId: target.OsmlsUserId, LockedDown: true, RecoveryLink: null })
      // No link from before this moment may end it, whatever becomes of that link.
      .onConflictDoUpdate({ target: accountSecurity.UserId, set: { LockedDown: true, RecoveryLink: null, ModificationTimestamp: new Date() } });
    await record(tx, by, target, [{ field: "Password", previous: null, next: null, type: "Account Locked Down", reason: why }]);
    // Where the member of staff was when they did it, as for anything else on the record.
    await recordAccountEvent(tx, { userId: target.OsmlsUserId, kind: "Account locked down", by, from });
  });
}

/**
 * Staff remove a member's passkeys: every one, since staff cannot tell which device is which. They
 * are signed out everywhere, and sign in next with their password. For a phone lost or sold, or
 * a passkey the member does not recognise.
 *
 * Not where a passkey is the member's only second step and this MLS asks one of them: then their
 * password alone must not be what lets them back in, and it is a reset (resetSecondStep), which
 * removes the passkeys and sends a link besides.
 *
 * The same staff may do it as may do anything else to that account, and nobody does it to their own
 * by this route: they remove their own on their account page, where their password is asked.
 */
export async function removePasskeysByStaff(actor: Member | null, key: unknown, reason: unknown, from?: Source): Promise<void> {
  if (!canSeeMembers(actor) || !isKey(key)) throw notFound();
  const why = checkedReason(reason);
  await db.transaction(async (tx) => {
    await takeAuthorityTurn(tx);
    const [target] = await tx.select().from(member).where(eq(member.MemberKey, key)).for("update");
    if (!target) throw notFound();
    const by = await actingOver(tx, actor, target);
    if (target.MemberKey === by.MemberKey) throw new ListingError("You cannot do this to your own account here. Remove it on your account page.");
    const [has] = await tx.select({ marked: user.twoFactorEnabled, proved: twoFactor.verified }).from(user).leftJoin(twoFactor, eq(twoFactor.userId, user.id)).where(eq(user.id, target.OsmlsUserId));
    const hasAuthenticator = has?.marked === true && has.proved === true;
    if (!hasAuthenticator && secondStepAskedOf(target, await latestSignInSettings(tx))) throw new ListingError("It is their second step, which this MLS requires of them. Reset their second step instead.");
    const gone = await tx.delete(passkey).where(eq(passkey.userId, target.OsmlsUserId)).returning({ id: passkey.id });
    if (gone.length === 0) throw new ListingError("They have no face or fingerprint sign-in to remove.");
    await tx.delete(session).where(eq(session.userId, target.OsmlsUserId));
    await record(tx, by, target, [{ field: "Passkey", previous: null, next: null, type: "Face Or Fingerprint Sign-In Removed", reason: why }]);
    await recordAccountEvent(tx, { userId: target.OsmlsUserId, kind: "Face or fingerprint sign-in removed by staff", by, from });
  });
}
