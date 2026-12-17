import type { Member, Office, Property } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { answerAsText, answersOf, displayAnswer, fieldsFor, type FieldDefinition } from "@/lib/listing-fields";
import { monthlyDues } from "@/lib/rules/field-relations";

/*
 * How a listing reads to another member. Its own page and the review of a draft
 * before it is published both draw it from here, so that what an agent looks
 * over is what will be seen.
 */

type Shown = { [K in "PropertyType" | "BedroomsTotal" | "BathroomsTotalInteger" | "LivingArea" | "LotSizeAcres" | "YearBuilt" | "Latitude" | "Longitude" | "CountyOrParish" | "ParcelNumber" | "ListingContractDate" | "PublicRemarks"]: Property[K] | null } & Pick<Property, "OsmlsLocalFields">;
type ShownShowing = { [K in "ShowingInstructions" | "ShowingRequirements" | "ShowingContactName" | "ShowingContactPhone" | "ShowingContactType" | "LockBoxType" | "LockBoxLocation"]: Property[K] | null };

export function ListingPhotos({ photos, address }: { photos: { url: string; order: number }[]; address: string }) {
  if (photos.length === 0) return <p className="card text-sm text-muted">No photos have been added to this listing.</p>;
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {photos.map((p) => (
        <li key={p.url}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.url} alt={`Photo ${p.order} of ${address}`} className="aspect-[4/3] w-full rounded-lg object-cover" />
        </li>
      ))}
    </ul>
  );
}

export function ListingDetails({ listing, definitions, agent, office, more = [] }: { listing: Shown; definitions: readonly (Pick<FieldDefinition, "name" | "label" | "kind" | "retired"> & { propertyTypes: readonly string[] })[]; agent: Pick<Member, "MemberFullName" | "MemberMlsId" | "MemberEmail" | "MemberDirectPhone">; office: Pick<Office, "OfficeName" | "OfficeMlsId">; /** Facts only a listing has, not a draft. */ more?: [string, string][] }) {
  const answers = answersOf(listing);
  const asked = fieldsFor(definitions, listing.PropertyType ?? "");
  // What this type of property is asked, answered or not, and any other answer the listing still has.
  const answered: [string, string][] = definitions
    .filter((d) => asked.includes(d) || Object.hasOwn(answers, d.name))
    .map((d) => [d.label, displayAnswer(d, answerAsText(answers[d.name])) ?? "Not answered"]);
  // The fees reported, by the month. Not a promise that there are no others.
  const dues = monthlyDues(listing);
  const facts: [string, string][] = [
    ["Property type", listing.PropertyType ?? "—"],
    // Land is not asked; an older land listing may still say.
    ...(listing.BedroomsTotal != null ? ([["Bedrooms", String(listing.BedroomsTotal)]] as [string, string][]) : []),
    ...(listing.BathroomsTotalInteger != null ? ([["Bathrooms", String(listing.BathroomsTotalInteger)]] as [string, string][]) : []),
    ["Living area", listing.LivingArea ? `${listing.LivingArea.toLocaleString("en-US")} sq ft` : "—"],
    ["Lot size", listing.LotSizeAcres != null ? `${listing.LotSizeAcres} acres` : "—"],
    ["Year built", listing.YearBuilt ? String(listing.YearBuilt) : "—"],
    ...answered,
    ...(dues != null ? ([["Reported dues a month", displayAnswer({ kind: "amount" }, String(dues))!]] as [string, string][]) : []),
    ["Map location", listing.Latitude != null && listing.Longitude != null ? `${listing.Latitude}, ${listing.Longitude}` : "Not set"],
    ["County", listing.CountyOrParish ?? "—"],
    ["Parcel number", listing.ParcelNumber ?? "—"],
    ["Listing contract date", formatDate(listing.ListingContractDate)],
    ...more,
  ];
  return (
    <div className="grid gap-6 md:grid-cols-3">
      <section className="card md:col-span-2">
        <h2 className="text-base font-semibold">Details</h2>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
              <dd className="break-words text-sm font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <h3 className="mt-5 text-sm font-semibold">Public remarks</h3>
        <p className="mt-1 whitespace-pre-line break-words text-sm">{listing.PublicRemarks ?? "—"}</p>
      </section>
      <section className="card">
        <h2 className="text-base font-semibold">Listing agent</h2>
        <p className="mt-3 text-sm font-medium">{agent.MemberFullName}</p>
        <p className="text-sm text-muted">Member ID {agent.MemberMlsId}</p>
        <p className="mt-2 text-sm">{office.OfficeName}</p>
        <p className="text-sm text-muted">Office ID {office.OfficeMlsId}</p>
        <p className="mt-2 text-sm">{agent.MemberEmail}</p>
        {agent.MemberDirectPhone && <p className="text-sm">{agent.MemberDirectPhone}</p>}
      </section>
    </div>
  );
}

export function ShowingDetails({ listing }: { listing: ShownShowing }) {
  const list = (v: string[] | null) => (v ?? []).join(", ");
  return (
    <section className="card" aria-labelledby="showing-heading" data-testid="showing">
      <h2 id="showing-heading" className="text-base font-semibold">
        Showing instructions
      </h2>
      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
        {(
          [
            ["Requirements", list(listing.ShowingRequirements)],
            ["Contact", [listing.ShowingContactName, listing.ShowingContactPhone].filter(Boolean).join(", ")],
            ["Contact is the", list(listing.ShowingContactType)],
            ["Lockbox type", list(listing.LockBoxType)],
            ["Lockbox location", listing.LockBoxLocation ?? ""],
          ] as [string, string][]
        ).map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
            <dd className="text-sm font-medium">{value || "—"}</dd>
          </div>
        ))}
      </dl>
      <h3 className="mt-4 text-sm font-semibold">Instructions</h3>
      <p className="mt-1 whitespace-pre-line text-sm">{listing.ShowingInstructions ?? "None entered."}</p>
    </section>
  );
}
