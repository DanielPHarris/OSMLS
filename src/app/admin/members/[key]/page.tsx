import Link from "next/link";
import { assistantsOfMember } from "@/lib/assistants";
import { appointAssistantAction, endAssistantAction } from "@/app/admin-actions";
import { inAnOffice, roleLabel } from "@/lib/lookups";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message, SaysWhatWent } from "@/components/messages";
import { PasswordLinkButton } from "@/components/password-link-button";
import { mlsTimes } from "@/lib/market-time";
import { can, capabilityOver } from "@/lib/access";
import { browserInBrief, getAccountEvents, isLockedDown, secondStepOf } from "@/lib/account-events";
import { ResetSecondStep } from "@/components/reset-second-step";
import { fieldLabel } from "@/lib/format";
import { CAPABILITIES, CAPABILITY_LABELS } from "@/lib/lookups";
import { mailEnabled } from "@/lib/mail";
import { getMemberForAdmin, getMemberHistory, listOffices } from "@/lib/members";
import { ACCOUNT_EVENTS_KEPT_DAYS, PASSWORD_LINK_HOURS } from "@/lib/rules/local";
import { requireMember } from "@/lib/session";
import { passkeysOf } from "@/lib/passkeys";
import { latestSignInSettings, secondStepAskedOf } from "@/lib/sign-in-settings";
import { changeMemberEmailAction, lockDownAccountAction, removePasskeysAction, resetSecondStepAction, moveMemberAction, sendPasswordLinkAction, setCapabilitiesAction, setMemberStatusAction, updateMemberAction } from "../../../admin-actions";

export default async function MemberPage({ params }: { params: Promise<{ key: string }> }) {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  const { key } = await params;
  // Null for anyone who may not administer, and for a member that does not exist, alike.
  const found = await getMemberForAdmin(current, key);
  if (!found) notFound();
  const { member: m, officeName } = found;
  const history = (await getMemberHistory(current, key)) ?? [];
  // Null for staff who do not manage members.
  const appointments = await assistantsOfMember(current, key);
  const offices = await listOffices();
  const officeNames = new Map(offices.map((o) => [o.OfficeKey, o.OfficeName]));
  const active = m.MemberStatus === "Active";
  const self = m.MemberKey === current.MemberKey;
  const isStaffAccount = m.OsmlsRole === "staff";
  // An agent is changed by whoever manages members, a staff account by whoever manages staff.
  const mayChange = can(current, capabilityOver(m));
  // Null unless this member of staff may act on this account.
  const events = await getAccountEvents(current, m);
  const lockedDown = events ? await isLockedDown(m.OsmlsUserId) : false;
  const secondStep = events ? await secondStepOf(m.OsmlsUserId) : null;
  const passkeys = events ? (await passkeysOf(m.OsmlsUserId)).length : 0;
  // A passkey stands as their second step where this MLS asks one of them and they have no authenticator.
  const passkeyStandsIn = passkeys > 0 && secondStep === "off" && secondStepAskedOf(m, await latestSignInSettings());
  // To or from MLS staff is managing staff. Between agent and brokerage staff is managing members.
  const mayChangeRole = can(current, "staff") || (can(current, "members") && !isStaffAccount);
  const kinds = (["agent", "brokerage", "staff"] as const).filter((k) => k !== "staff" || can(current, "staff"));
  const shown = (field: string, value: string | null) =>
    value == null ? "—" : field === "OfficeKey" ? (officeNames.get(value) ?? value) : field === "MemberStatus" && value === "Inactive" ? "Suspended" : value;
  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/members" className="text-sm text-brand">
          ← All members
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">{m.MemberFullName}</h1>
        <p className="text-sm text-muted" data-testid="member-summary">
          {m.MemberMlsId} · {m.MemberEmail} · {m.OsmlsRole === "staff" ? "MLS staff" : `${roleLabel(m.OsmlsRole)}, ${officeName ?? "no office"}`}
        </p>
      </div>

      <SaysWhatWent>
        {!mayChange && (
          <section className="card space-y-3" data-testid="member-read-only">
            <p className="text-sm">
              {isStaffAccount
                ? "This is an MLS staff account. Changing it takes the Manage staff capability, which you do not hold."
                : "This is an agent. Changing an agent takes the Manage members capability, which you do not hold."}
            </p>
            {!isStaffAccount && mayChangeRole && (
              <ActionForm action={updateMemberAction.bind(null, m.MemberKey)} goes className="space-y-3">
                <input type="hidden" name="firstName" value={m.MemberFirstName} />
                <input type="hidden" name="lastName" value={m.MemberLastName} />
                <input type="hidden" name="memberId" value={m.MemberMlsId} />
                <input type="hidden" name="phone" value={m.MemberDirectPhone ?? ""} />
                <input type="hidden" name="role" value="staff" />
                <p className="text-sm text-muted">
                  You can make this member MLS staff. That removes their office, and they can administer nothing until they
                  are given capabilities.
                </p>
                <button className="btn">Make MLS staff</button>
              </ActionForm>
            )}
          </section>
        )}
      </SaysWhatWent>

      {mayChange && (
      <section className="card space-y-3" aria-labelledby="details-heading" data-testid="member-details">
        <h2 id="details-heading" className="text-base font-semibold">
          {mayChangeRole ? "Details and role" : "Details"}
        </h2>
        <ActionForm action={updateMemberAction.bind(null, m.MemberKey)} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="label">
              First name
              <input name="firstName" required maxLength={80} defaultValue={m.MemberFirstName} className="field" />
              <FieldError name="firstName" />
            </label>
            <label className="label">
              Last name
              <input name="lastName" required maxLength={80} defaultValue={m.MemberLastName} className="field" />
              <FieldError name="lastName" />
            </label>
            <label className="label">
              Member ID
              <input name="memberId" required maxLength={40} defaultValue={m.MemberMlsId} className="field" />
              <FieldError name="memberId" />
            </label>
            <label className="label">
              Phone (optional)
              <input name="phone" maxLength={40} defaultValue={m.MemberDirectPhone ?? ""} className="field" />
            </label>
            {mayChangeRole ? (
              <>
                <label className="label">
                  Role
                  <select name="role" defaultValue={m.OsmlsRole} className="field">
                    {kinds.map((k) => (
                      <option key={k} value={k}>
                        {roleLabel(k)}
                      </option>
                    ))}
                  </select>
                  <FieldError name="role" />
                </label>
                <label className="label">
                  Office, only when making MLS staff an agent or brokerage staff
                  <select name="officeKey" defaultValue="" className="field">
                    <option value="">None</option>
                    {offices.filter((o) => o.OfficeStatus === "Active").map((o) => (
                      <option key={o.OfficeKey} value={o.OfficeKey}>
                        {o.OfficeName}
                      </option>
                    ))}
                  </select>
                  <FieldError name="officeKey" />
                </label>
              </>
            ) : (
              <input type="hidden" name="role" value={m.OsmlsRole} />
            )}
          </div>
          {mayChangeRole && (
            <p className="text-xs text-muted">
              Making a member an agent needs an office and takes away their capabilities; making one MLS staff removes
              their office, and they can administer nothing until they are given capabilities. Listings keep the office
              recorded on them.
            </p>
          )}
          <button className="btn">Save details</button>
        </ActionForm>
      </section>
      )}

      {inAnOffice(m.OsmlsRole) && mayChange && (
        <section className="card space-y-3" aria-labelledby="office-heading" data-testid="member-office">
          <h2 id="office-heading" className="text-base font-semibold">
            Office:{" "}
            {m.OfficeKey && can(current, "offices") ? (
              <Link href={`/admin/offices/${m.OfficeKey}`} className="text-brand underline" data-testid="member-office-name">
                {officeName}
              </Link>
            ) : (
              <span data-testid="member-office-name">{officeName ?? "none"}</span>
            )}
          </h2>
          <p className="text-sm text-muted">
            Moving an agent changes at once what they may see of colleagues&rsquo; listings: the old office&rsquo;s
            office-only documents and showing details go, and the new office&rsquo;s come. Their own listings keep the
            office recorded on them, and they remain the listing agent.
          </p>
          <ActionForm action={moveMemberAction.bind(null, m.MemberKey)} className="space-y-3">
            <label className="label">
              Move to
              <select name="officeKey" required defaultValue="" className="field">
                <option value="" disabled>
                  Choose an office
                </option>
                {offices
                  .filter((o) => o.OfficeStatus === "Active" && o.OfficeKey !== m.OfficeKey)
                  .map((o) => (
                    <option key={o.OfficeKey} value={o.OfficeKey}>
                      {o.OfficeName}
                    </option>
                  ))}
              </select>
              <FieldError name="officeKey" />
            </label>
            <label className="label block">
              Reason for the move
              <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
              <FieldError name="reason" />
            </label>
            <button className="btn">Move agent</button>
          </ActionForm>
        </section>
      )}

      {m.OsmlsRole === "staff" && can(current, "staff") && (
        <section className="card space-y-3" aria-labelledby="capabilities-heading" data-testid="member-capabilities">
          <h2 id="capabilities-heading" className="text-base font-semibold">
            Capabilities
          </h2>
          <p className="text-sm text-muted">
            What this staff account may administer. A change applies from their next action, including in a session
            already open. Capabilities do not change what staff may do to listings and documents.
            {!active && " This account is suspended, so its capabilities allow nothing until it is reinstated."}
          </p>
          <ActionForm action={setCapabilitiesAction.bind(null, m.MemberKey)} className="space-y-3">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {CAPABILITIES.map((capability) => (
                <label key={capability} className="flex items-center gap-1">
                  <input type="checkbox" name="capability" value={capability} defaultChecked={m.OsmlsCapabilities.includes(capability)} />
                  {CAPABILITY_LABELS[capability]}
                </label>
              ))}
            </div>
            <label className="label block">
              Reason for the change
              <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
              <FieldError name="reason" />
            </label>
            <button className="btn">Save capabilities</button>
          </ActionForm>
        </section>
      )}

      {appointments && !isStaffAccount && (
        <section className="card space-y-3" aria-labelledby="assistants-heading" data-testid="member-assistants">
          <h2 id="assistants-heading" className="text-base font-semibold">
            Assistants
          </h2>
          <p className="text-sm text-muted">
            An assistant can do, to this agent&rsquo;s own listings, what the agent can do as their agent. An appointment ends by itself when
            either person is suspended or leaves the brokerage.
          </p>
          {appointments.length === 0 && <p className="text-sm text-muted">None.</p>}
          <ul className="divide-y divide-line text-sm">
            {appointments.map((a) => (
              <li key={a.AssistantKey} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>
                  {a.agentKey === m.MemberKey ? `Assisted by ${a.assistant}` : `Assistant to ${a.agent}`}
                  {a.Status === "Requested" && <span className="block text-xs text-muted">Named by the agent, and waiting for approval</span>}
                </span>
                <ActionForm action={endAssistantAction.bind(null, a.AssistantKey)}>
                  <button className="btn-secondary !px-3">{a.Status === "Active" ? "End" : "Decline"}</button>
                </ActionForm>
              </li>
            ))}
          </ul>
          {m.OsmlsRole === "agent" && active && (
            <ActionForm action={appointAssistantAction.bind(null, m.MemberKey)} className="grid gap-3 border-t border-line pt-3 sm:grid-cols-3">
              <label className="label">
                Member ID of the assistant
                <input name="assistantId" required maxLength={40} className="field" />
                <FieldError name="assistantId" />
                <FieldError name="assistantKey" />
              </label>
              <label className="label">
                Reason
                <input name="reason" required maxLength={500} className="field" />
                <FieldError name="reason" />
              </label>
              <div className="flex items-end justify-end">
                <button className="btn-secondary">Appoint assistant</button>
              </div>
            </ActionForm>
          )}
        </section>
      )}

      {mayChange && (
      <section className="card space-y-3" aria-labelledby="signin-heading" data-testid="member-sign-in">
        <h2 id="signin-heading" className="text-base font-semibold">
          Sign-in
        </h2>
        <ActionForm action={changeMemberEmailAction.bind(null, m.MemberKey)} className="flex flex-wrap items-end gap-3">
          <label className="label">
            Email they sign in with
            <input name="email" type="email" required maxLength={254} defaultValue={m.MemberEmail} className="field" />
            <FieldError name="email" />
          </label>
          <button className="btn-secondary">Change email</button>
        </ActionForm>
        <p className="text-sm text-muted">
          You never set a member&rsquo;s password. A link lets them choose their own; it works once, for{" "}
          {PASSWORD_LINK_HOURS} hours, and using it signs them out everywhere else.
        </p>
        <PasswordLinkButton action={sendPasswordLinkAction.bind(null, m.MemberKey)} emailed={mailEnabled()} />
      </section>
      )}

      <section className="card space-y-3" aria-labelledby="access-heading" data-testid="member-access">
        <h2 id="access-heading" className="text-base font-semibold">
          Access: <span data-testid="member-status">{active ? "Active" : "Suspended"}</span>
        </h2>
        <p className="text-sm text-muted">
          A suspended member is refused everything at once, including through sessions already open. Their client links
          stop working and their email alerts stop. Nothing of theirs is deleted, and reinstating restores it all.
        </p>
        {self ? (
          <p className="text-sm">You cannot suspend your own account.</p>
        ) : !mayChange ? null : (
          <ActionForm action={setMemberStatusAction.bind(null, m.MemberKey, active ? "Inactive" : "Active")} className="space-y-3">
            <label className="label block">
              Reason
              <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
              <FieldError name="reason" />
            </label>
            <button className="btn">{active ? "Suspend access" : "Reinstate access"}</button>
          </ActionForm>
        )}
      </section>

      {events && (
        <section className="card space-y-3 overflow-x-auto" aria-labelledby="security-heading" data-testid="member-security">
          <h2 id="security-heading" className="text-base font-semibold">
            Sign-ins and account security
          </h2>
          {lockedDown && (
            <Message tone="attention" role="note" testId="member-locked-down">
              <p className="font-medium">This account is locked down.</p>
              <p className="mt-1">
                It has no password, and &ldquo;Forgot password?&rdquo; sends it nothing. When you are sure of who you are dealing with, send a password link
                above: using it lets them back in and ends the lock-down. If their mailbox may be in the wrong hands, change their sign-in address
                first.
              </p>
            </Message>
          )}
          {self ? (
            <p className="text-sm">You cannot lock down your own account. Another member of staff can.</p>
          ) : (
            <>
              <p className="text-sm text-muted">
                If this account may be in someone else&rsquo;s hands, lock it down. At once they are signed out everywhere, their password stops
                working, any link to set one stops working, and their face or fingerprint sign-in is removed. From then on &ldquo;Forgot password?&rdquo; sends them nothing: they get back in only
                with a password link that you send, above, when you are sure of who you are dealing with. If their mailbox may be in the wrong hands
                too, change their sign-in address first.
              </p>
              <ActionForm action={lockDownAccountAction.bind(null, m.MemberKey)} className="space-y-3">
                <label className="label block">
                  Reason
                  <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
                  <FieldError name="reason" />
                </label>
                <div className="flex justify-end">
                  <button className="btn">Lock down this account</button>
                </div>
              </ActionForm>
            </>
          )}
          <div className="space-y-2 border-t border-line pt-3" data-testid="member-second-step">
            <h3 className="text-sm font-semibold">
              Two-step sign-in: <span data-testid="member-second-step-state">{secondStep === "on" ? "On" : secondStep === "waiting" ? "Reset, waiting to be set up again" : "Off"}</span>
            </h3>
            {secondStep === "off" && !passkeyStandsIn ? (
              <p className="text-sm text-muted">{passkeys > 0 ? "They have no authenticator app. Their password, or their face or fingerprint, signs them in." : "They sign in with their password alone. There is nothing to reset."}</p>
            ) : self ? (
              <p className="text-sm">You cannot reset your own second step. Another member of staff can.</p>
            ) : (
              <>
                <p className="text-sm text-muted">
                  {passkeyStandsIn && "Their face or fingerprint sign-in is their second step, which this MLS requires of them. "}
                  For someone who has lost their phone and their recovery codes. Resetting ends their sessions and cancels the old authenticator and
                  codes, and their face or fingerprint sign-in. They are sent a link that works once: with it and their password they set up a
                  second step again. Their password alone, or the link alone, opens nothing. If their mailbox may be in the wrong hands, change
                  their sign-in address first.
                </p>
                <ResetSecondStep action={resetSecondStepAction.bind(null, m.MemberKey)} />
              </>
            )}
          </div>
          <SaysWhatWent className="space-y-2 border-t border-line pt-3">
          <div className="space-y-2" data-testid="member-passkeys">
            <h3 className="text-sm font-semibold">
              Face or fingerprint sign-in: <span data-testid="member-passkey-state">{passkeys === 0 ? "Off" : passkeys === 1 ? "On, set up once" : `On, set up ${passkeys} times`}</span>
            </h3>
            {passkeys === 0 ? (
              <p className="text-sm text-muted">Nothing to remove.</p>
            ) : passkeyStandsIn ? (
              <p className="text-sm text-muted">It is their second step. To take it away, reset their second step, above.</p>
            ) : self ? (
              <p className="text-sm">Remove your own on your account page.</p>
            ) : (
              <>
                <p className="text-sm text-muted">
                  For a phone or computer that is lost or sold, or a sign-in they do not recognise. Every one is removed, they are signed out everywhere,
                  and they sign in next with their password. They can set it up again when they like.
                </p>
                <ActionForm action={removePasskeysAction.bind(null, m.MemberKey)} className="space-y-3" goes>
                  <label className="label block">
                    Reason
                    <textarea name="reason" required maxLength={500} rows={2} className="field w-full" />
                    <FieldError name="reason" />
                  </label>
                  <div className="flex justify-end">
                    <button className="btn">Remove their face or fingerprint sign-in</button>
                  </div>
                </ActionForm>
              </>
            )}
          </div>
          </SaysWhatWent>
          {events.length === 0 ? (
            <p className="text-sm text-muted">Nothing is recorded for this account yet.</p>
          ) : (
            <table className="w-full border-collapse text-sm" data-testid="member-account-events">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2 pr-3">What</th>
                  <th className="py-2 pr-3">From address</th>
                  <th className="py-2 pr-3">Browser</th>
                  <th className="py-2">By</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.EventKey} className="border-b border-line last:border-0">
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(e.At)}</td>
                    <td className="py-2 pr-3">{e.Kind}</td>
                    <td className="py-2 pr-3">{e.IpAddress ?? "Not reported"}</td>
                    <td className="py-2 pr-3" title={e.UserAgent ?? undefined}>
                      {browserInBrief(e.UserAgent)}
                    </td>
                    <td className="py-2">{e.ByName ?? "The member"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-xs text-muted">
            The last {events.length === 100 ? "100 entries" : "entries"}, newest first. Kept for {ACCOUNT_EVENTS_KEPT_DAYS} days. The address and browser are as reported to
            this installation, and can be made up by whoever sends a request.
          </p>
        </section>
      )}

      <section className="card overflow-x-auto" aria-labelledby="record-heading">
        <h2 id="record-heading" className="mb-3 text-base font-semibold">
          Change record
        </h2>
        {history.length === 0 ? (
          <p className="text-sm text-muted">No administrative changes are recorded for this member.</p>
        ) : (
          <table className="w-full border-collapse text-sm" data-testid="member-history">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">What</th>
                <th className="py-2 pr-3">From</th>
                <th className="py-2 pr-3">To</th>
                <th className="py-2 pr-3">By</th>
                <th className="py-2">Reason</th>
              </tr>
            </thead>
            <tbody>
              {history.map(({ entry, changedByName }) => (
                <tr key={entry.HistoryTransactionalKey} className="border-b border-line last:border-0">
                  <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(entry.ModificationTimestamp)}</td>
                  <td className="py-2 pr-3">
                    {entry.ChangeType}
                    {entry.FieldName !== "Password" && entry.FieldName !== "MemberStatus" && `: ${fieldLabel(entry.FieldName)}`}
                  </td>
                  <td className="py-2 pr-3">{shown(entry.FieldName, entry.PreviousValue)}</td>
                  <td className="py-2 pr-3">{shown(entry.FieldName, entry.NewValue)}</td>
                  <td className="py-2 pr-3">{changedByName}</td>
                  <td className="py-2">{entry.OsmlsCorrectionReason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
