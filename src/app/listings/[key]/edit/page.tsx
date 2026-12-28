import Link from "next/link";
import { canViewExpiration, managesListing } from "@/lib/access";
import { notFound, redirect } from "next/navigation";
import { ListingForm } from "@/components/listing-form";
import { correctOriginalPrice, deletePhoto, savePhotoOrder, uploadPhoto } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { FieldError } from "@/components/messages";
import { DocumentManager } from "@/components/document-manager";
import { PhotoManager } from "@/components/photo-manager";
import { latestFairHousingSettings } from "@/lib/fair-housing-settings";
import { listFieldDefinitions } from "@/lib/field-definitions";
import { formatFileSize, formatFileType } from "@/lib/format";
import { answerAsInput, answersOf } from "@/lib/listing-fields";
import { brokerageOnlyAllowed, canEdit, getListing } from "@/lib/listings";
import { buyerAgentChoice, listAgentChoices } from "@/lib/members";
import {
  DEFAULT_DOCUMENT_PERMISSION,
  DOCUMENT_PERMISSIONS,
  DOCUMENT_PERMISSION_LABELS,
  LOCK_BOX_TYPES,
  PROPERTY_TYPES,
  SHOWING_CONTACT_TYPES,
  SHOWING_REQUIREMENTS,
  STANDARD_STATUSES,
  type DocumentPermission,
  type StandardStatus,
} from "@/lib/lookups";
import { getMapConfig } from "@/lib/map-config";
import { isTerminal, statusesOpenTo } from "@/lib/rules/status";
import { latestStatusChangeSettings } from "@/lib/status-changes";
import { requireMember } from "@/lib/session";

export default async function EditListingPage({ params }: { params: Promise<{ key: string }> }) {
  const current = await requireMember();
  const found = await getListing((await params).key, current);
  if (!found) notFound();
  const { listing, photos, documents, expirationDate } = found;
  const status = listing.StandardStatus as StandardStatus;
  const isStaff = current.OsmlsRole === "staff";
  if (!canEdit(current, listing) || (!isStaff && isTerminal(status))) redirect(`/listings/${listing.ListingKey}`);

  const initial: Record<string, string> = {};
  for (const [k, v] of Object.entries(listing)) {
    if (Array.isArray(v)) initial[k] = v.join("|");
    else if (typeof v === "boolean") initial[k] = v ? "yes" : "no";
    else if (v != null && typeof v !== "object") initial[k] = String(v);
  }
  for (const [name, answer] of Object.entries(answersOf(listing))) initial[name] = answerAsInput(answer);
  // The buyer's agent is asked for by name and member ID, and stored by key.
  if (expirationDate) initial.ExpirationDate = expirationDate;
  const buyerAgent = await buyerAgentChoice(listing);
  if (buyerAgent) {
    initial.BuyerAgentMemberId = buyerAgent;
    delete initial.BuyerAgentFullName;
    delete initial.BuyerOfficeName;
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/listings/${listing.ListingKey}`} className="text-sm text-brand">
          ← Back to listing
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">
          {isStaff ? "Correct" : "Edit"} listing {listing.ListingId}
        </h1>
        <p className="text-sm text-muted">{listing.UnparsedAddress}</p>
      </div>
      <ListingForm
        withoutExpiration={!canViewExpiration(current, listing)}
        brokerageOnly={listing.OsmlsSeenBy === "Listing brokerage only" || (await brokerageOnlyAllowed())}
        listingKey={listing.ListingKey}
        initial={initial}
        statusOptions={isStaff ? STANDARD_STATUSES : [status, ...statusesOpenTo((await latestStatusChangeSettings()).rules, status, managesListing(current, listing))]}
        propertyTypes={PROPERTY_TYPES}
        fields={await listFieldDefinitions()}
        isStaffCorrection={isStaff}
        cancelHref={`/listings/${listing.ListingKey}`}
        mapConfig={getMapConfig()}
        showingChoices={{ requirements: SHOWING_REQUIREMENTS, contactTypes: SHOWING_CONTACT_TYPES, lockBoxTypes: LOCK_BOX_TYPES }}
        members={await listAgentChoices()}
        fairHousing={(await latestFairHousingSettings()).remindersOn}
      />
      {isStaff && (
        <section className="card space-y-3" aria-labelledby="original-price-heading" data-testid="original-price">
          <h2 id="original-price-heading" className="text-base font-semibold">
            Original list price
          </h2>
          <p className="text-sm text-muted">
            The price this listing was first entered at. Correct it here only if it was entered wrongly. This is not a
            price change: the list price stays as it is, and nobody is told the price moved.
          </p>
          <ActionForm action={correctOriginalPrice.bind(null, listing.ListingKey)} className="space-y-3">
            <label className="label block">
              Original list price
              <input name="OriginalListPrice" inputMode="decimal" required defaultValue={String(listing.OriginalListPrice)} className="field" />
              <FieldError name="OriginalListPrice" />
            </label>
            <label className="label block">
              Reason for the correction
              <textarea name="correctionReason" required maxLength={500} rows={2} className="field w-full" />
              <FieldError name="correctionReason" />
            </label>
            <button className="btn-secondary">Correct original price</button>
          </ActionForm>
        </section>
      )}
      <DocumentManager
        listingKey={listing.ListingKey}
        documents={documents.map((d) => ({
          MediaKey: d.MediaKey,
          name: d.ShortDescription ?? "",
          permission: d.Permission ?? DEFAULT_DOCUMENT_PERMISSION,
          type: formatFileType(d.MediaType),
          size: formatFileSize(d.OsmlsFileSize),
        }))}
        permissions={DOCUMENT_PERMISSIONS.map((p) => ({ value: p, label: DOCUMENT_PERMISSION_LABELS[p as DocumentPermission] }))}
        defaultPermission={DEFAULT_DOCUMENT_PERMISSION}
        isStaffCorrection={isStaff}
      />
      <PhotoManager
        photos={photos.map((p) => ({ key: p.MediaKey, order: p.Order, url: `/media/${p.MediaKey}` }))}
        actions={{ add: uploadPhoto.bind(null, listing.ListingKey), order: savePhotoOrder.bind(null, listing.ListingKey), remove: deletePhoto }}
        isStaffCorrection={isStaff}
      />
    </div>
  );
}
