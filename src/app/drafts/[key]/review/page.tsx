import type { Metadata } from "next";
import { Message } from "@/components/messages";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ListingDetails, ListingPhotos, ShowingDetails } from "@/components/listing-details";
import { PublishDraft } from "@/components/publish-draft";
import { publishedAs, reviewDraft } from "@/lib/drafts";
import { labelOf } from "@/lib/entry-form";
import { formatDate, formatMoney } from "@/lib/format";
import { INITIAL_STATUSES } from "@/lib/rules/status";
import { requireMember } from "@/lib/session";

export const metadata: Metadata = { title: "Review a draft · OSMLS" };

/** A draft as other members would see it, and the only place it is published from. */
export default async function ReviewPage({ params }: { params: Promise<{ key: string }> }) {
  const current = await requireMember();
  if (current.OsmlsRole !== "agent") redirect("/search");
  const { key } = await params;
  const found = await reviewDraft(current, key);
  if (!found) {
    const listingKey = await publishedAs(current, key);
    if (listingKey) redirect(`/listings/${listingKey}`);
    notFound();
  }
  // Nothing here may show anything that is not in `found`: the seal vouches for that and no more.
  const { asListing, problems, photoKeys } = found;
  const address = found.address ?? "No address yet";
  const left = problems.length;
  // The same, by the names an agent knows it by, so that if it changes they can be told what did.
  const { OsmlsLocalFields, ...builtIn } = asListing;
  const named = [
    ...Object.entries(builtIn).map(([name, value]) => [labelOf([], name), value]),
    ...found.definitions.map((d) => [d.label, OsmlsLocalFields[d.name] ?? null]),
    ["Photos", photoKeys],
    ["Listing agent", found.agent],
    ["Office", found.office],
    ["Brokerage", found.brokerage],
  ];
  const parts = Object.fromEntries(named.map(([label, value]) => [label, JSON.stringify(value)]));
  return (
    <div className="space-y-6">
      <div>
        <Link href={`/drafts/${key}`} className="text-sm text-brand">
          ← Back to editing
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">Review before publishing</h1>
        <p className="text-sm text-muted">Only you can see this until you publish it.</p>
      </div>

      {left > 0 && (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-5" data-testid="review-left">
          <h2 className="text-base font-semibold text-amber-900">
            {left} {left === 1 ? "thing" : "things"} left to finish
          </h2>
          <ul className="mt-2 space-y-1 text-sm">
            {problems.map((p) => (
              <li key={p.name}>
                <Link href={`/drafts/${key}#question-${p.name}`} className="text-brand underline">
                  {p.label}
                </Link>
                {p.message && <span className="text-red-800"> {p.message}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Not part of what other members see, so it is said apart from that, and first. */}
      {asListing.ExpirationDate && (
        <Message tone="attention" role="note" testId="review-expiration">
          <strong>Listing agreement expires {formatDate(asListing.ExpirationDate)}.</strong> When the agreement ends, OSMLS marks the listing Expired by itself and it leaves the market, unless you have extended the date first. Check it against the signed agreement. Only you and MLS staff are shown this date.
        </Message>
      )}

      {asListing.OsmlsSeenBy === "Listing brokerage only" ? (
        <Message tone="attention" role="note" testId="review-display">
          <strong>Filed for the listing brokerage only.</strong> No other member of this MLS will see it or find it, and it goes to no feed, client link or client copy. Check this against the seller&apos;s signed instruction.
        </Message>
      ) : asListing.OsmlsSeenBy != null && asListing.OsmlsSeenBy !== "Everyone" ? (
        <Message tone="attention" role="note" testId="review-display">
          <strong>Seen by members of this MLS only.</strong> It will not be on client links, client copies or public sites. Check this against the seller&apos;s signed instruction.
        </Message>
      ) : (
        asListing.InternetAddressDisplayYN === false && (
          <Message tone="attention" role="note" testId="review-display">
            <strong>The address will be withheld from public display.</strong> Client links, client copies and public sites will show this listing without its street address or map position. Check this against the seller&apos;s signed instruction.
          </Message>
        )
      )}

      <p className="text-sm" data-testid="review-brokerage">
        This listing will be held by <strong>{found.brokerage.BrokerageName}</strong>, and serviced from {found.office.OfficeName}.
      </p>

      <section aria-label="As other members will see it" className="space-y-6 rounded-lg border border-line p-4 sm:p-5" data-testid="review-listing">
        <div>
          <p className="text-sm text-muted">As other members will see it</p>
          <p className="break-words text-2xl font-semibold">{address}</p>
          <p className="text-2xl font-bold" data-testid="list-price">
            {formatMoney(asListing.ListPrice)}
          </p>
        </div>
        <ListingPhotos photos={photoKeys.map((k, i) => ({ url: `/drafts/photo/${k}`, order: i + 1 }))} address={address} />
        <ListingDetails listing={asListing} definitions={found.definitions} agent={found.agent} office={found.office} />
        <ShowingDetails listing={asListing} />
      </section>

      <section className="card space-y-2 text-sm" data-testid="review-notes">
        <h2 className="text-base font-semibold">Worth a look</h2>
        {photoKeys.length === 0 && <p>There are no photos. Members would see this listing without any. You can add them afterwards.</p>}
        {asListing.Latitude == null && <p>There is no map location, so it will not appear on the map in a search.</p>}
        {found.setAside.length > 0 && (
          <Message tone="attention">
            Not part of the listing, because {asListing.PropertyType} is not asked for {found.setAside.length === 1 ? "it" : "them"}: {found.setAside.join(", ")}. Publishing discards {found.setAside.length === 1 ? "this answer" : "these answers"}.
          </Message>
        )}
        {found.retired.length > 0 && (
          <Message tone="attention">
            Not part of the listing, because your MLS no longer asks: {found.retired.join(", ")}. Publishing discards {found.retired.length === 1 ? "this answer" : "these answers"}.
          </Message>
        )}
        <p className="text-muted">{found.blank.length === 0 ? "Every question has an answer." : found.blank.length > 15 ? `${found.blank.length} optional questions were left blank. They are shown as blank or not answered, never as zero or no.` : `Left blank: ${found.blank.join(", ")}.`}</p>
      </section>

      <PublishDraft draftKey={key} seal={found.seal} parts={parts} statuses={INITIAL_STATUSES} left={left} />
    </div>
  );
}
