"use server";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { FormState } from "@/app/actions";
import { createDataConsumer, revokeDataConsumer } from "@/lib/data-exchange";
import { commitImport, previewImport } from "@/lib/imports";
import { ListingError } from "@/lib/listings";
import { mailEnabled } from "@/lib/mail";
import { sourceOf } from "@/lib/account";
import { saveSignInSettings } from "@/lib/sign-in-settings";
import { lockDownAccount, removePasskeysByStaff, resetSecondStep, changeMemberEmail, createMember, moveMember, sendPasswordLink, setCapabilities, setMemberStatus, setPasswordWithLink, updateMember } from "@/lib/members";
import { createOffice, setMainOffice, setOfficeStatus, updateOffice } from "@/lib/offices";
import { getCurrentMember } from "@/lib/session";
import { saveFairHousingSettings } from "@/lib/fair-housing-settings";
import { SettingsMovedOn, saveMarketTimeSettings } from "@/lib/settings";
import { saveVisibilitySettings } from "@/lib/visibility";
import { saveExpirationSettings } from "@/lib/expiration";
import { TransferMovedOn, reassignAllOf, reassignListing, transferListing, transferWithOffice } from "@/lib/changing-hands";
import { appointAssistant, decideAssistant, endAssistant, memberKeyById, nameAssistant, saveAssistantSettings } from "@/lib/assistants";
import { ClosingMovedOn, closeOffice } from "@/lib/office-closing";
import { endPosition, givePosition } from "@/lib/positions";
import { STATUS_CHANGES, changeName, saveStatusChangeSettings } from "@/lib/status-changes";
import { EXPIRING_CHOICES } from "@/lib/expiration-rules";

/*
 * Every action asks who is signed in and hands that to src/lib/members.ts,
 * which decides whether they may. Someone who may not is answered "not found".
 */

export type MemberFormState = FormState & {
  /** A password link to pass on by hand, when it could not be emailed. Shown once. */
  link?: string;
  /** What else to say once a member is added, and whose page to point to. */
  detail?: string;
  memberKey?: string;
};

function failure(err: unknown, values?: Record<string, string>): FormState {
  if (err instanceof ListingError) {
    if (err.message === "Not found.") notFound();
    return { message: err.message, errors: err.fieldErrors, values };
  }
  throw err;
}

export async function createMemberAction(_previous: MemberFormState, formData: FormData): Promise<MemberFormState> {
  const current = await getCurrentMember();
  const values: Record<string, string> = {};
  for (const [key, value] of formData) if (typeof value === "string") values[key] = value;
  let made: Awaited<ReturnType<typeof createMember>>;
  try {
    made = await createMember(current, values);
  } catch (err) {
    return failure(err, values);
  }
  revalidatePath("/", "layout");
  const { emailedTo, link } = made.passwordLink;
  return {
    ok: true,
    link: link ?? undefined,
    memberKey: made.member.MemberKey,
    message: `${made.member.MemberFullName} was added.`,
    // With email off, nothing went wrong: the link is simply shown.
    detail: emailedTo ? `A link to set a password was emailed to ${emailedTo}.` : mailEnabled() ? "The link to set a password could not be emailed." : undefined,
  };
}

export async function setMemberStatusAction(key: string, status: "Active" | "Inactive", _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await setMemberStatus(current, key, status, formData.get("reason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: status === "Inactive" ? "Access suspended." : "Access reinstated." };
}

export async function lockDownAccountAction(key: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await lockDownAccount(current, key, formData.get("reason"), sourceOf(await headers()));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Locked down. They are signed out everywhere, their password and any password link no longer work, and “Forgot password?” will send them nothing until a link you send is used." };
}

export async function removePasskeysAction(key: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await removePasskeysByStaff(current, key, formData.get("reason"), sourceOf(await headers()));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Removed. They are signed out everywhere, and sign in next with their password." };
}

export async function resetSecondStepAction(key: string, _previous: MemberFormState, formData: FormData): Promise<MemberFormState> {
  const current = await getCurrentMember();
  let sent: Awaited<ReturnType<typeof resetSecondStep>>;
  try {
    sent = await resetSecondStep(current, key, formData.get("reason"), formData.get("confirmed"), sourceOf(await headers()));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return {
    ok: true,
    link: sent.link ?? undefined,
    message: sent.emailedTo
      ? `Reset. Their old authenticator, recovery codes and face or fingerprint sign-in no longer work, they are signed out everywhere, and a link to set up a new second step was emailed to ${sent.emailedTo}.`
      : `Reset. Their old authenticator, recovery codes and face or fingerprint sign-in no longer work, and they are signed out everywhere. ${mailEnabled() ? "The link to set up a new one could not be emailed." : ""} Pass the link below to them by a way you are sure reaches them.`,
  };
}

export async function saveSignInSettingsAction(basedOn: number, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await saveSignInSettings(current, formData.get("secondStepRequiredFor"), formData.get("trustedDevicesAllowed"), basedOn, formData.get("reason"));
  } catch (err) {
    return { ...failure(err), startOver: err instanceof SettingsMovedOn };
  } finally {
    revalidatePath("/", "layout");
  }
  return { ok: true, message: "Saved. Anyone it now covers who has no second step sets one up at their next sign-in, or at their next click if they are signed in." };
}

export async function updateMemberAction(key: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  const values: Record<string, string> = {};
  for (const [name, value] of formData) if (typeof value === "string") values[name] = value;
  try {
    await updateMember(current, key, values);
  } catch (err) {
    return failure(err, values);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Details saved." };
}

export async function changeMemberEmailAction(key: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await changeMemberEmail(current, key, formData.get("email"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Email changed. They now sign in with the new address, and any password link sent earlier no longer works." };
}

export async function sendPasswordLinkAction(key: string): Promise<MemberFormState> {
  const current = await getCurrentMember();
  let sent: Awaited<ReturnType<typeof sendPasswordLink>>;
  try {
    sent = await sendPasswordLink(current, key);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return {
    ok: true,
    link: sent.link ?? undefined,
    message: sent.emailedTo
      ? `A new link was emailed to ${sent.emailedTo}. Any earlier link no longer works.`
      : `${mailEnabled() ? "A new link was made but could not be emailed." : "A new link was made."} Any earlier link no longer works.`,
  };
}

export async function moveMemberAction(key: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await moveMember(current, key, formData.get("officeKey"), formData.get("reason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Moved. Their listings keep the office recorded on them." };
}

export async function setCapabilitiesAction(key: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await setCapabilities(current, key, formData.getAll("capability"), formData.get("reason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Capabilities saved. They apply from this member's next action." };
}

export async function saveSettingsAction(basedOn: number, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await saveMarketTimeSettings(
      current,
      {
        accumulatingStatuses: formData.getAll("accumulatingStatuses"),
        relistingGapDays: formData.get("relistingGapDays"),
        brokerageChangeResets: formData.get("brokerageChangeResets") != null,
        addressFallback: formData.get("addressFallback") != null,
        gapEndpoint: formData.get("gapEndpoint"),
        timeZone: formData.get("timeZone"),
      },
      basedOn,
      formData.get("reason"),
    );
  } catch (err) {
    return { ...failure(err), startOver: err instanceof SettingsMovedOn };
  } finally {
    // Also after a refusal: a save refused as out of date must show the current values.
    revalidatePath("/", "layout");
  }
  return { ok: true, message: "Settings saved. Every figure is now worked out with them." };
}

export async function saveExpirationSettingsAction(basedOn: number, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await saveExpirationSettings(
      current,
      { days: Object.fromEntries(EXPIRING_CHOICES.map((status) => [status, formData.get(`days.${status}`)])), noticeDays: formData.get("noticeDays") },
      basedOn,
      formData.get("reason"),
    );
  } catch (err) {
    return { ...failure(err), startOver: err instanceof SettingsMovedOn };
  } finally {
    // Also after a refusal: a save refused as out of date must show the current rules.
    revalidatePath("/", "layout");
  }
  return { ok: true, message: "Rules saved. They apply to agreements that end from now on." };
}

/**
 * Closes an office as the screen showed it: each person as decided for them, and each listing whose agent cannot
 * work on it to the agent chosen for it. Held to the people and listings the screen showed.
 */
export async function closeOfficeAction(officeKey: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  const shownPeople = formData.getAll("shownPeople").filter((k): k is string => typeof k === "string");
  const people = Object.fromEntries(shownPeople.map((key) => [key, formData.get(`person.${key}`)]));
  const listingsTo: Record<string, unknown> = {};
  for (const [name, value] of formData.entries()) if (name.startsWith("listing.") && value) listingsTo[name.slice("listing.".length)] = value;
  let done: Awaited<ReturnType<typeof closeOffice>>;
  try {
    done = await closeOffice(
      current,
      officeKey,
      { brokerageKey: formData.get("shownBrokerage"), everyone: formData.get("everyone"), people, listingsTo, shownListings: formData.getAll("shownListings") },
      formData.get("reason"),
    );
  } catch (err) {
    if (err instanceof ClosingMovedOn) revalidatePath("/", "layout");
    return { ...failure(err), startOver: err instanceof ClosingMovedOn };
  }
  revalidatePath("/", "layout");
  redirect(`/admin/offices/${officeKey}?closed=${done.moved}-${done.suspended}-${done.followed}-${done.given}`);
}

/** An agent names their own assistant. */
export async function nameAssistantAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  let outcome: "Active" | "Requested";
  try {
    outcome = await nameAssistant(current, formData.get("assistantKey"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: outcome === "Active" ? "They are now your assistant." : "Sent for approval. They are not your assistant until a responsible broker or manager approves." };
}

export async function decideAssistantAction(assistantKey: string, approve: boolean): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await decideAssistant(current, assistantKey, approve);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: approve ? "Approved." : "Declined." };
}

export async function endAssistantAction(assistantKey: string): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await endAssistant(current, assistantKey);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Ended." };
}

/** MLS staff appoint an assistant to an agent, naming the assistant by member ID. */
export async function appointAssistantAction(agentKey: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await appointAssistant(current, agentKey, await memberKeyById(current, formData.get("assistantId")), formData.get("reason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Assistant appointed." };
}

export async function saveAssistantSettingsAction(basedOn: number, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await saveAssistantSettings(current, formData.get("appointedBy"), basedOn, formData.get("reason"));
  } catch (err) {
    return { ...failure(err), startOver: err instanceof SettingsMovedOn };
  } finally {
    revalidatePath("/", "layout");
  }
  return { ok: true, message: "Saved. It decides how the next assistant is appointed." };
}

export async function saveVisibilitySettingsAction(basedOn: number, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await saveVisibilitySettings(current, formData.get("brokerageOnlyAllowed"), basedOn, formData.get("reason"));
  } catch (err) {
    return { ...failure(err), startOver: err instanceof SettingsMovedOn };
  } finally {
    revalidatePath("/", "layout");
  }
  return { ok: true, message: "Saved. It decides how a listing can be filed from now on." };
}

export async function saveFairHousingSettingsAction(basedOn: number, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await saveFairHousingSettings(current, formData.get("reader"), formData.get("aiMonthlyLimit"), basedOn, formData.get("reason"));
  } catch (err) {
    return { ...failure(err), startOver: err instanceof SettingsMovedOn };
  } finally {
    revalidatePath("/", "layout");
  }
  return { ok: true, message: "Saved. It takes effect the next time a listing or draft is opened." };
}

export async function reassignListingAction(listingKey: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await reassignListing(current, listingKey, formData.get("toAgent"), formData.get("reason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Listing reassigned." };
}

/** Every open listing of one agent's that the person acting may reassign, to another agent, with one reason. */
export async function reassignAllOfAction(fromAgentKey: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  let given: number;
  try {
    // Only the listings the page showed, named by it.
    given = await reassignAllOf(current, fromAgentKey, formData.getAll("listings"), formData.get("toAgent"), formData.get("reason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: `${given} ${given === 1 ? "listing" : "listings"} reassigned.` };
}

/** A transfer as staff reviewed it: to that agent, at that brokerage. Refused if the agent is no longer with it. */
export async function transferListingAction(listingKey: string, to: { agentKey: string; brokerageKey: string; asOf: string }, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await transferListing(current, listingKey, to, formData.get("reason"), formData.get("authorizedBy"));
  } catch (err) {
    // The review is drawn again, as things are now.
    if (err instanceof TransferMovedOn) revalidatePath("/", "layout");
    return { ...failure(err), startOver: err instanceof TransferMovedOn };
  }
  revalidatePath("/", "layout");
  redirect(`/listings/${listingKey}?notice=transferred`);
}

/** The listings ticked, to the brokerage the page showed the office as being in. Refused if the office is no longer in it. */
export async function transferWithOfficeAction(officeKey: string, toBrokerageKey: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  let moved: number;
  try {
    moved = await transferWithOffice(current, officeKey, toBrokerageKey, formData.getAll("listings"), formData.get("reason"), formData.get("authorizedBy"));
  } catch (err) {
    if (err instanceof TransferMovedOn) revalidatePath("/", "layout");
    return { ...failure(err), startOver: err instanceof TransferMovedOn };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: `${moved} ${moved === 1 ? "listing" : "listings"} transferred.` };
}

export async function saveStatusChangeSettingsAction(basedOn: number, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await saveStatusChangeSettings(current, Object.fromEntries(STATUS_CHANGES.map(([from, to]) => [changeName(from, to), formData.get(changeName(from, to))])), basedOn, formData.get("reason"));
  } catch (err) {
    return { ...failure(err), startOver: err instanceof SettingsMovedOn };
  } finally {
    // Also after a refusal: a save refused as out of date must show the current rules.
    revalidatePath("/", "layout");
  }
  return { ok: true, message: "Rules saved. They decide who may make each change from now on." };
}

export type DataConsumerFormState = FormState & {
  /** The new bearer token. It is shown this once and cannot be read back later. */
  token?: string;
};

export async function createDataConsumerAction(_previous: DataConsumerFormState, formData: FormData): Promise<DataConsumerFormState> {
  const current = await getCurrentMember();
  let made: Awaited<ReturnType<typeof createDataConsumer>>;
  try {
    made = await createDataConsumer(current, { name: formData.get("name"), feed: formData.get("feed"), expiresInDays: formData.get("expiresInDays") });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, token: made.token, message: `${made.consumer.ConsumerName} was added.` };
}

export async function revokeDataConsumerAction(key: string): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await revokeDataConsumer(current, key);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Revoked. Its token is refused from now on. To let the system back in, add it again." };
}

export async function previewImportAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  const file = formData.get("file");
  let made: Awaited<ReturnType<typeof previewImport>>;
  try {
    made = await previewImport(current, {
      sourceName: formData.get("sourceName"),
      fileName: file instanceof File ? file.name : undefined,
      text: file instanceof File ? await file.text() : undefined,
    });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  redirect(`/admin/imports/${made.ImportKey}`);
}

export async function commitImportAction(key: string): Promise<FormState> {
  const current = await getCurrentMember();
  let outcome: Awaited<ReturnType<typeof commitImport>>;
  try {
    outcome = await commitImport(current, key);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  if (outcome.stale) {
    return { message: "Nothing was created. A row that was going to be created no longer passes, so the preview has been brought up to date. Look at it again before committing." };
  }
  return { ok: true, message: `${outcome.created} ${outcome.created === 1 ? "listing was" : "listings were"} created.` };
}

export async function createOfficeAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  const values: Record<string, string> = {};
  for (const [name, value] of formData) if (typeof value === "string") values[name] = value;
  let made: Awaited<ReturnType<typeof createOffice>>;
  try {
    made = await createOffice(current, values);
  } catch (err) {
    return failure(err, values);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: `${made.OfficeName} was added.` };
}

export async function updateOfficeAction(key: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  const values: Record<string, string> = {};
  for (const [name, value] of formData) if (typeof value === "string") values[name] = value;
  try {
    await updateOffice(current, key, values);
  } catch (err) {
    return failure(err, values);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Details saved." };
}

export async function setMainOfficeAction(key: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await setMainOffice(current, key, formData.get("mainOfficeKey"), formData.get("reason"), formData.get("confirmed") === "yes");
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Brokerage saved." };
}

export async function givePositionAction(officeKey: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await givePosition(current, { officeKey, memberKey: formData.get("memberKey"), position: formData.get("position"), whole: formData.get("reach") === "brokerage" }, formData.get("reason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Position given." };
}

export async function endPositionAction(positionKey: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await endPosition(current, positionKey, formData.get("reason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Position ended." };
}

export async function setOfficeStatusAction(key: string, status: "Active" | "Inactive", _previous: FormState, formData: FormData): Promise<FormState> {
  const current = await getCurrentMember();
  try {
    await setOfficeStatus(current, key, status, formData.get("reason"));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: status === "Inactive" ? "Office deactivated." : "Office reactivated." };
}

/** No account is involved: holding the link staff sent is what allows it. */
export async function setPasswordAction(token: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const password = formData.get("password");
  if (password !== formData.get("confirm")) return { message: "The two passwords do not match.", errors: { confirm: "The two passwords do not match." } };
  try {
    await setPasswordWithLink(token, password, sourceOf(await headers()));
  } catch (err) {
    if (err instanceof ListingError) return { message: err.message, errors: err.fieldErrors };
    throw err;
  }
  return { ok: true, message: "Password set. You can now sign in." };
}
