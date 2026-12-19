import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CloseOfficeForm } from "@/components/close-office-form";
import { Message } from "@/components/messages";
import { reviewClosing } from "@/lib/office-closing";
import { requireMember } from "@/lib/session";
import { closeOfficeAction } from "../../../../admin-actions";

export const metadata: Metadata = { title: "Close office" };

/**
 * Closing an office, on one screen: what becomes of each person in it and of
 * each listing the closing touches, and one reason. Nothing is saved until all
 * of it can be, and it is held to what this screen showed.
 */
export default async function CloseOfficePage({ params }: { params: Promise<{ key: string }> }) {
  const current = await requireMember();
  const { key } = await params;
  // Null for anyone who does not hold both "Manage offices" and "Manage members".
  const review = await reviewClosing(current, key);
  if (!review) notFound();
  const { office: o, people, offices, listings, agents } = review;
  const back = (
    <Link href={`/admin/offices/${o.OfficeKey}`} className="text-sm text-brand">
      ← Back to {o.OfficeName}
    </Link>
  );
  if (review.stopped)
    return (
      <div className="space-y-4">
        {back}
        <h1 className="text-2xl font-semibold">Close {o.OfficeName}</h1>
        <Message tone="refused" role="alert" testId="closing-stopped">
          {review.stopped}
        </Message>
      </div>
    );
  return (
    <div className="space-y-6">
      <div>
        {back}
        <h1 className="mt-1 text-2xl font-semibold">Close {o.OfficeName}</h1>
        <p className="text-sm text-muted">
          {review.brokerageName}. Decide what happens to each person, deal with any listings that need a new agent, and review it before anything
          is saved. It is all done together or not at all, and every change is recorded with the one reason you give.
        </p>
      </div>
      <CloseOfficeForm
        action={closeOfficeAction.bind(null, o.OfficeKey)}
        review={{ officeKey: o.OfficeKey, officeName: o.OfficeName, brokerageKey: o.OsmlsBrokerageKey, brokerageName: review.brokerageName, people, offices, listings, agents }}
      />
    </div>
  );
}
