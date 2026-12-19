import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { transferListingAction } from "@/app/admin-actions";
import { ActionForm } from "@/components/action-form";
import { FieldError, Message } from "@/components/messages";
import { isStaff } from "@/lib/access";
import { reviewTransfer, type TransferReview } from "@/lib/changing-hands";
import { formatDate } from "@/lib/format";
import { ListingError } from "@/lib/listings";
import { requireMember } from "@/lib/session";

export const metadata: Metadata = { title: "Transfer listing" };

/**
 * What a transfer would do, before it is made. The receiving brokerage shown
 * here is the one the transfer is then held to: if the agent is with another
 * by the time it is sent, nothing is transferred and this is shown again.
 */
export default async function TransferPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ to?: string }> }) {
  const current = await requireMember();
  if (!isStaff(current)) notFound();
  const { key } = await params;
  let review: TransferReview | null = null;
  let problem: string | null = null;
  try {
    review = await reviewTransfer(current, key, (await searchParams).to);
    if (!review) notFound();
  } catch (err) {
    if (!(err instanceof ListingError)) throw err;
    problem = err.message;
  }
  const back = (
    <Link href={`/listings/${key}`} className="text-sm text-brand">
      ← Back to listing
    </Link>
  );
  if (!review)
    return (
      <div className="space-y-4">
        {back}
        <h1 className="text-2xl font-semibold">Transfer listing</h1>
        <Message tone="refused" role="alert">
          {problem} Nothing was transferred.
        </Message>
      </div>
    );
  const { listing, from, to } = review;
  return (
    <div className="space-y-6">
      <div>
        {back}
        <h1 className="mt-1 text-2xl font-semibold">Transfer listing {listing.ListingId}</h1>
        <p className="text-sm text-muted">{listing.UnparsedAddress}</p>
      </div>
      <section className="card space-y-3" data-testid="transfer-review">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="font-semibold">From</dt>
            <dd data-testid="transfer-from">{from.name}</dd>
            <dd className="text-muted">
              {from.agent}, {from.office}
            </dd>
          </div>
          <div>
            <dt className="font-semibold">To</dt>
            <dd data-testid="transfer-to">{to.brokerage}</dd>
            <dd className="text-muted">
              {to.agent}, {to.office}
            </dd>
          </div>
        </dl>
        <Message tone="attention" role="note">
          The listing becomes the receiving brokerage&rsquo;s, and the brokerage that holds it now, and its agents, lose it at once. These go with
          it and will be seen by the receiving brokerage&rsquo;s people: its {review.documents} {review.documents === 1 ? "document" : "documents"},
          its showing instructions, and the date its agreement ends
          {review.expirationDate ? ` (${formatDate(review.expirationDate)})` : ""}. Go back and correct or remove first anything that should not go.
        </Message>
        <ActionForm action={transferListingAction.bind(null, listing.ListingKey, { agentKey: to.agentKey, brokerageKey: to.brokerageKey, asOf: to.asOf })} className="space-y-3">
          <FieldError name="toAgent" />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="label">
              Reason
              <input name="reason" required maxLength={500} className="field" />
              <FieldError name="reason" />
            </label>
            <label className="label">
              Who authorized it
              <input name="authorizedBy" required maxLength={500} className="field" placeholder="Seller's release, both brokers by email" />
              <FieldError name="authorizedBy" />
            </label>
          </div>
          <button className="btn">Transfer to {to.brokerage.replace(/ \(brokerage .*\)$/, "")}</button>
        </ActionForm>
      </section>
    </div>
  );
}
