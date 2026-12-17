import type { Metadata } from "next";
import { SaysWhatWent } from "@/components/messages";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DeleteDraft } from "@/components/delete-draft";
import { mlsTimes } from "@/lib/market-time";
import { draftAddress, listDrafts } from "@/lib/drafts";
import { formatMoney } from "@/lib/format";
import { requireMember } from "@/lib/session";

export const metadata: Metadata = { title: "My drafts · OSMLS" };

export default async function DraftsPage() {
  const formatDateTime = await mlsTimes();
  const current = await requireMember();
  if (current.OsmlsRole !== "agent") redirect("/search");
  const drafts = await listDrafts(current);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">My drafts</h1>
          <p className="text-sm text-muted">Listings you have begun and not published. No one else can see them. A draft stays here until you delete it.</p>
        </div>
        {/* Never fetched ahead: each has an address of its own. */}
        <Link href="/drafts/new" prefetch={false} className="btn">
          New listing
        </Link>
      </div>
      <SaysWhatWent>
        {drafts.length === 0 ? (
          <p className="card text-sm text-muted">No drafts yet. Start a new listing with whatever you have: an address, a photo, or a single fact.</p>
        ) : (
          <ul className="space-y-3" data-testid="drafts">
            {drafts.map(({ draft, firstPhotoKey, photoCount, left }) => {
              const address = draftAddress(draft.Answers);
              const price = Number((draft.Answers.ListPrice ?? "").trim() || NaN);
              return (
                <li key={draft.DraftKey} className="card grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-4 !p-4 sm:grid-cols-[8rem_minmax(0,1fr)_auto]">
                  {firstPhotoKey ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/drafts/photo/${firstPhotoKey}`} alt="" className="aspect-[4/3] w-full rounded object-cover" />
                  ) : (
                    <div className="flex aspect-[4/3] w-full items-center justify-center rounded bg-paper text-xs text-muted">No photos</div>
                  )}
                  <div className="min-w-0">
                    <h2 className="font-semibold break-words">{address ?? "No address yet"}</h2>
                    <p className="text-sm">
                      {[price > 0 ? formatMoney(price) : draft.Answers.ListPrice ? "Price needs fixing" : "No price yet", draft.Answers.PropertyType ?? "No property type yet", `${photoCount} ${photoCount === 1 ? "photo" : "photos"}`].join(" · ")}
                    </p>
                    <p className={`text-sm font-semibold ${left ? "text-amber-900" : "text-green-800"}`}>{left ? `${left} ${left === 1 ? "thing" : "things"} left to finish` : "Everything needed is here"}</p>
                    <p className="text-xs text-muted">
                      Changed {formatDateTime(draft.ModificationTimestamp)} · Started {formatDateTime(draft.OriginalEntryTimestamp)}
                    </p>
                  </div>
                  <div className="flex gap-2 max-sm:col-span-2">
                    <Link href={`/drafts/${draft.DraftKey}${left ? "" : "/review"}`} className="btn max-sm:flex-1" aria-label={`${left ? "Continue" : "Review"} ${address ?? "the draft with no address"}`}>
                      {left ? "Continue" : "Review"}
                    </Link>
                    <DeleteDraft draftKey={draft.DraftKey} what={`the draft ${address ? `for ${address}` : "with no address"}`} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </SaysWhatWent>
    </div>
  );
}
