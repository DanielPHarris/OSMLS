import Link from "next/link";
import { agentsToReassignTo, brokerageName } from "@/lib/changing-hands";
import { reassignListingAction } from "@/app/admin-actions";
import { roleLabel } from "@/lib/lookups";
import { FieldError, Message } from "@/components/messages";
import { notFound } from "next/navigation";
import { ReportLinks } from "@/components/report-view";
import { ListingDetails, ListingPhotos, ShowingDetails } from "@/components/listing-details";
import { StatusBadge } from "@/components/status-badge";
import {
  fieldLabel,
  formatDate,
  formatFileSize,
  formatFileType,
  formatHistoryValue,
  formatMoney,
} from "@/lib/format";
import { DOCUMENT_PERMISSION_LABELS, type DocumentPermission } from "@/lib/lookups";
import { listFieldDefinitions } from "@/lib/field-definitions";
import { displayAnswer } from "@/lib/listing-fields";
import { LEFT_BROKERAGE, canEdit, canViewHistory, getHistory, getListing } from "@/lib/listings";
import { getMarketTimeline } from "@/lib/market-research";
import { getMarketTime, mlsTimes } from "@/lib/market-time";
import { collectionsForListing } from "@/lib/saved-work";
import { addToCollectionAction, removeFromCollectionAction } from "../../saved-work-actions";
import type { StandardStatus } from "@/lib/lookups";
import { isTerminal } from "@/lib/rules/status";
import { requireMember } from "@/lib/session";
import { ActionForm } from "@/components/action-form";
import { ShareSection } from "@/components/share-section";
import { clientCopyRefusal } from "@/lib/rules/client-copy";
import { FlagsSection, RelistingLinkSection } from "@/components/flags-section";
import { assistsWith, authorityOver, isListingAgent, isListingSide } from "@/lib/access";
import { flagsOnListing, getRelistingLink, listFlags } from "@/lib/compliance";


const NOTICES: Record<string, string> = {
  transferred: "Listing transferred.",
  published: "Published. Other members can see this listing now.",
  saved: "Changes saved.",
  unchanged: "Nothing was changed.",
};

export default async function ListingPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  // getListing leaves out whatever this viewer may not see.
  const found = await getListing((await params).key, current);
  if (!found) notFound();
  const { listing, agent, office, photos, documents, showingVisible, expirationDate } = found;
  const notice = NOTICES[(await searchParams).notice ?? ""];
  const isStaff = current.OsmlsRole === "staff";
  const editable = canEdit(current, listing) && (isStaff || !isTerminal(listing.StandardStatus as StandardStatus));
  // Still named as the listing agent, but no longer with the brokerage that holds the listing.
  const leftBrokerage = !isStaff && listing.ListAgentKey === current.MemberKey && !canEdit(current, listing);
  // Not its agent, and able to work on it by a position held at its brokerage.
  const capacity = !isStaff && !isListingAgent(current, listing) ? authorityOver(current, listing) : null;
  const assisting = assistsWith(current, listing);
  // Null for anyone who may not reassign it: the listing's own agent, a colleague, an administrator.
  const reassignTo = await agentsToReassignTo(current, listing);
  const heldBy = (await brokerageName(listing.OsmlsBrokerageKey)) ?? "its brokerage";
  const history = canViewHistory(current) ? await getHistory(listing.ListingKey) : null;
  const marketTime = (await getMarketTime([listing.ListingKey])).get(listing.ListingKey);
  const timeline = await getMarketTimeline(listing.ListingKey);
  // Each of these answers according to the viewer. Only compliance staff are given who raised a flag.
  const flags = await flagsOnListing(current, listing.ListingKey);
  const staffFlags = await listFlags(current, { listing: listing.ListingKey });
  const relistingLink = await getRelistingLink(current, listing.ListingKey);
  // The viewer's own collections only.
  const collections = await collectionsForListing(current, listing.ListingKey);

  const definitions = await listFieldDefinitions();
  const definitionOf = (name: string) => definitions.find((d) => d.name === name);
  const historyValue = (field: string, value: string | null) => {
    const d = definitionOf(field);
    return d ? (displayAnswer(d, value) ?? "Not answered") : formatHistoryValue(field, value);
  };

  return (
    <div className="space-y-6">
      {notice && (
        <Message tone="done">{notice}</Message>
      )}
      {capacity && (
        <p className="text-sm text-muted" data-testid="acting-capacity">
          You can work on this listing as {capacity}. What you change is recorded as yours, in that position.
        </p>
      )}
      {!capacity && assisting && (
        <p className="text-sm text-muted" data-testid="acting-capacity">
          You can work on this listing as assistant to {agent?.MemberFullName ?? "its agent"}. What you change is recorded as yours, on their behalf.
        </p>
      )}
      {leftBrokerage && (
        <Message tone="attention" role="note" testId="left-brokerage">{LEFT_BROKERAGE}</Message>
      )}
      {listing.OsmlsSeenBy === "Listing brokerage only" ? (
        <Message tone="attention" role="note" testId="seller-display">
          Filed for the listing brokerage only, on the seller&apos;s instruction. It is seen by people with the brokerage that holds it and by MLS staff. No other member of this MLS can see it or find it, and it is in no feed, client link or client copy.
        </Message>
      ) : listing.OsmlsSeenBy !== "Everyone" ? (
        <Message tone="attention" role="note" testId="seller-display">
          The seller has kept this listing from public display. Members of this MLS can see it. It is not on client links, client copies or public sites.
        </Message>
      ) : (
        !listing.InternetAddressDisplayYN && (
          <Message tone="attention" role="note" testId="seller-display">
            The seller has withheld the address from public display. Client links, client copies and public sites show this listing without its street address or map position.
          </Message>
        )
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted">
            Listing <span data-testid="listing-id">{listing.ListingId}</span>
          </p>
          <h1 className="text-2xl font-semibold">{listing.UnparsedAddress}</h1>
          <div className="mt-2 flex items-center gap-3">
            <span className="text-2xl font-bold" data-testid="list-price">
              {formatMoney(listing.ListPrice)}
            </span>
            <StatusBadge status={listing.StandardStatus} />
          </div>
        </div>
        <div className="actions">
          <Link href={`/listings/${listing.ListingKey}/comparables`} className="btn-secondary">
            Find comparables
          </Link>
          <ReportLinks href={(copy) => `/reports/listing/${listing.ListingKey}?copy=${copy}`} />
          {editable && (
            <Link href={`/listings/${listing.ListingKey}/edit`} className="btn">
              {isStaff ? "Correct listing" : "Edit listing"}
            </Link>
          )}
        </div>
      </div>

      <ListingPhotos photos={photos.map((p) => ({ url: `/media/${p.MediaKey}`, order: p.Order }))} address={listing.UnparsedAddress} />

      <ListingDetails
        listing={listing}
        definitions={definitions}
        agent={agent}
        office={office}
        more={[
          ["On market date", formatDate(listing.OnMarketDate)],
          ["Original list price", formatMoney(listing.OriginalListPrice)],
          // Confidential: here only for the listing agent and MLS staff.
          ...(expirationDate ? ([["Listing agreement expires", `${formatDate(expirationDate)} (seen only by the listing agent, the responsible broker and managers, and MLS staff)`]] as [string, string][]) : []),
          ...(listing.StandardStatus === "Closed"
            ? ([
                ["Close price", formatMoney(listing.ClosePrice)],
                ["Close date", formatDate(listing.CloseDate)],
                [
                  "Buyer represented by",
                  listing.OsmlsBuyerRepresentation === "No agent"
                    ? "No agent"
                    : listing.OsmlsBuyerRepresentation
                      ? `${listing.BuyerAgentFullName}, ${listing.BuyerOfficeName}${listing.OsmlsBuyerRepresentation === "Agent outside this MLS" ? " (outside this MLS)" : ""}`
                      : "Not recorded",
                ],
              ] as [string, string][])
            : []),
          ["Last changed", formatDateTime(listing.ModificationTimestamp)],
        ]}
      />

      <section className="card" aria-labelledby="market-heading" data-testid="market">
        <h2 id="market-heading" className="text-base font-semibold">
          Time on market
        </h2>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">Days on market</dt>
            <dd className="text-sm font-medium" data-testid="dom">
              {marketTime?.daysOnMarket ?? 0}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">Cumulative days on market</dt>
            <dd className="text-sm font-medium" data-testid="cdom">
              {marketTime?.cumulativeDaysOnMarket ?? 0}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">First on market</dt>
            <dd className="text-sm font-medium">{formatDate(marketTime?.firstOnMarketDate)}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">Off market</dt>
            <dd className="text-sm font-medium">{formatDate(marketTime?.offMarketDate)}</dd>
          </div>
        </dl>
        {marketTime && marketTime.continues.length > 0 && (
          <p className="mt-3 text-sm text-muted">
            The cumulative figure includes earlier listings of this property: {marketTime.continues.join(", ")}.
          </p>
        )}
        <p className="mt-3 text-xs text-muted">
          Counted by this MLS&apos;s own rules. Figures from different MLSs are not comparable.
        </p>
        <h3 className="mt-4 text-sm font-semibold">Price and status timeline</h3>
        <table className="mt-2 w-full border-collapse" data-testid="timeline">
          <tbody>
            {timeline.map((entry, i) => (
              <tr key={i} className="border-b border-line last:border-0">
                <td className="td w-32 whitespace-nowrap">{formatDate(entry.date)}</td>
                <td className="td w-40">{entry.event}</td>
                <td className="td">{entry.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card" aria-labelledby="collections-heading" data-testid="listing-collections">
        <h2 id="collections-heading" className="text-base font-semibold">
          Your collections
        </h2>
        {collections.length === 0 ? (
          <p className="mt-2 text-sm text-muted">
            You have no collections yet.{" "}
            <Link href="/collections" className="text-brand underline">
              Create one
            </Link>{" "}
            to keep listings together.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {collections.map((c) => (
              <li key={c.CollectionKey} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <Link href={`/collections/${c.CollectionKey}`} className="text-sm font-medium text-brand underline">
                  {c.CollectionName}
                </Link>
                {c.contains ? (
                  <ActionForm action={removeFromCollectionAction.bind(null, c.CollectionKey, listing.ListingKey)} className="flex items-center gap-3">
                    <span className="text-sm text-muted">In this collection</span>
                    <button className="btn-secondary !px-3 !py-1" aria-label={`Remove from ${c.CollectionName}`}>
                      Remove
                    </button>
                  </ActionForm>
                ) : (
                  <ActionForm action={addToCollectionAction}>
                    <input type="hidden" name="collection" value={c.CollectionKey} />
                    <input type="hidden" name="listing" value={listing.ListingKey} />
                    <button className="btn-secondary !px-3 !py-1" aria-label={`Add to ${c.CollectionName}`}>
                      Add
                    </button>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">Only you can see which collections a listing is in.</p>
      </section>

      <ShareSection
        viewer={current}
        target={{ listing: listing.ListingKey }}
        refusal={clientCopyRefusal(listing) ?? undefined}
      />

      {showingVisible && <ShowingDetails listing={listing} />}

      {documents.length > 0 && (
        <section className="card" aria-labelledby="documents-heading" data-testid="documents">
          <h2 id="documents-heading" className="text-base font-semibold">
            Documents
          </h2>
          <ul className="mt-3 divide-y divide-line">
            {documents.map((d) => (
              <li key={d.MediaKey} className="flex flex-wrap items-baseline justify-between gap-3 py-2">
                <div>
                  <a href={`/documents/${d.MediaKey}`} className="font-medium text-brand underline">
                    {d.ShortDescription}
                  </a>
                  <span className="ml-2 text-sm text-muted">
                    {formatFileType(d.MediaType)}, {formatFileSize(d.OsmlsFileSize)}
                  </span>
                </div>
                <span className="text-xs text-muted">
                  Visible to: {DOCUMENT_PERMISSION_LABELS[d.Permission as DocumentPermission] ?? "restricted"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(reassignTo || isStaff) && !isTerminal(listing.StandardStatus as StandardStatus) && (
        <section className="card space-y-4" aria-labelledby="hands-heading" data-testid="changing-hands">
          <h2 id="hands-heading" className="text-base font-semibold">
            Agent and brokerage
          </h2>
          <p className="text-sm text-muted">
            Held by {heldBy}. Giving it to another agent of {heldBy} is reassigning. Nothing else about the listing changes, and it is recorded in
            the listing&rsquo;s history with your reason.
          </p>
          {reassignTo && (
            <div data-testid="reassign-form">
            <ActionForm action={reassignListingAction.bind(null, listing.ListingKey)} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="label">
                  Reassign to
                  <select name="toAgent" defaultValue="" required className="field">
                    <option value="">Choose an agent</option>
                    {reassignTo.map((a) => (
                      <option key={a.MemberKey} value={a.MemberKey}>
                        {a.MemberFullName} ({a.MemberMlsId}), {a.officeName}
                      </option>
                    ))}
                  </select>
                  <FieldError name="toAgent" />
                </label>
                <label className="label">
                  Reason
                  <input name="reason" required maxLength={500} className="field" />
                  <FieldError name="reason" />
                </label>
              </div>
              <button className="btn-secondary">Reassign listing</button>
            </ActionForm>
            </div>
          )}
          {isStaff && (
            <form action={`/listings/${listing.ListingKey}/transfer`} method="get" className="space-y-3 border-t border-line pt-4" data-testid="transfer-form">
              <h3 className="text-sm font-semibold">Transfer to another brokerage</h3>
              <p className="text-sm text-muted">
                For MLS staff, on someone&rsquo;s authorization. You will be shown which brokerage it would go to, and what goes with it, before
                anything is transferred.
              </p>
              <label className="label block max-w-xs">
                Member ID of the agent it goes to
                <input name="to" required maxLength={40} className="field" />
              </label>
              <button className="btn-secondary">Review transfer</button>
            </form>
          )}
        </section>
      )}

      {history && (
        <section className="card overflow-x-auto" aria-labelledby="history-heading">
          <h2 id="history-heading" className="text-base font-semibold">
            Change history
          </h2>
          <p className="text-sm text-muted">Visible to MLS staff only. Entries cannot be edited or deleted.</p>
          <table className="mt-3 w-full border-collapse" data-testid="history-table">
            <thead>
              <tr className="border-b border-line">
                <th className="th">When</th>
                <th className="th">Who</th>
                <th className="th">Field</th>
                <th className="th">Previous</th>
                <th className="th">New</th>
                <th className="th">Note</th>
              </tr>
            </thead>
            <tbody>
              {history.map(({ entry, changedByName, changedByRole }) => (
                <tr key={entry.HistoryTransactionalKey} className="border-b border-line last:border-0">
                  <td className="td whitespace-nowrap">{formatDateTime(entry.ModificationTimestamp)}</td>
                  <td className="td">
                    {entry.OsmlsChangedBySystem ? (
                      <>
                        OSMLS
                        <span className="block text-xs text-muted">Automatic, by rule</span>
                      </>
                    ) : (
                      <>
                        {changedByName}
                        <span className="block text-xs text-muted">
                          {entry.ChangedByMemberID} · {roleLabel(changedByRole ?? "")}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="td">{definitionOf(entry.FieldName)?.label ?? fieldLabel(entry.FieldName)}</td>
                  <td className="td">{historyValue(entry.FieldName, entry.PreviousValue)}</td>
                  <td className="td">{historyValue(entry.FieldName, entry.NewValue)}</td>
                  <td className="td">
                    {entry.ChangeType}
                    {entry.OsmlsChangedBySystem && (
                      <span className="block">
                        <strong>Rule:</strong> {entry.OsmlsRule}
                        {entry.OsmlsRuleVersion != null && ` (settings version ${entry.OsmlsRuleVersion})`}
                      </span>
                    )}
                    {entry.OsmlsCapacity && (
                      <span className="block text-muted" data-testid="history-capacity">
                        As {entry.OsmlsCapacity}
                        {entry.OsmlsOnBehalfOfMemberID && `, on behalf of ${entry.OsmlsOnBehalfOfMemberID}`}
                      </span>
                    )}
                    {entry.OsmlsAuthorizedBy && (
                      <span className="block" data-testid="history-authorized-by">
                        <strong>Authorized by:</strong> {entry.OsmlsAuthorizedBy}
                      </span>
                    )}
                    {entry.OsmlsStaffCorrection && (
                      <span className="block text-amber-900">
                        <strong>Staff correction:</strong> {entry.OsmlsCorrectionReason}
                      </span>
                    )}
                    {!entry.OsmlsStaffCorrection && entry.OsmlsCorrectionReason && (
                      <span className="block text-muted" data-testid="history-origin">
                        {entry.OsmlsCorrectionReason}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {relistingLink && <RelistingLinkSection listingKey={listing.ListingKey} link={relistingLink} />}
      <FlagsSection listingKey={listing.ListingKey} flags={flags} staffFlags={staffFlags} listingSide={isListingSide(current, listing)} />
    </div>
  );
}
