import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { deleteDraftPhoto, saveDraftPhotoOrder, uploadDraftPhoto } from "@/app/draft-actions";
import { DraftEditor } from "@/components/draft-editor";
import { draftState, getDraft, publishedAs } from "@/lib/drafts";
import { latestFairHousingSettings } from "@/lib/fair-housing-settings";
import { listFieldDefinitions } from "@/lib/field-definitions";
import { brokerageOnlyAllowed, isKey } from "@/lib/listings";
import { LOCK_BOX_TYPES, PROPERTY_TYPES, SHOWING_CONTACT_TYPES, SHOWING_REQUIREMENTS } from "@/lib/lookups";
import { getMapConfig } from "@/lib/map-config";
import { requireMember } from "@/lib/session";

export const metadata: Metadata = { title: "Draft listing · OSMLS" };

export default async function DraftPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ new?: string }> }) {
  const current = await requireMember();
  if (current.OsmlsRole !== "agent") redirect("/search");
  const { key } = await params;
  const found = await getDraft(current, key);
  const listingKey = found ? null : await publishedAs(current, key);
  if (listingKey) redirect(`/listings/${listingKey}`);
  // A new draft has an address before it has anything in it. Someone else's looks the same from here, and will not save.
  if (!found && !(isKey(key) && (await searchParams).new)) notFound();
  const fields = await listFieldDefinitions();
  return (
    <DraftEditor
      key={key}
      draftKey={key}
      begun={!!found}
      initial={found ? { answers: found.answers, problems: found.problems, setAside: found.setAside, retired: found.retired } : draftState(fields, {})}
      fields={fields}
      brokerageOnly={await brokerageOnlyAllowed()}
      fairHousing={(await latestFairHousingSettings()).remindersOn}
      photos={(found?.photos ?? []).map((p) => ({ key: p.PhotoKey, order: p.Order, url: `/drafts/photo/${p.PhotoKey}` }))}
      photoActions={{ add: uploadDraftPhoto.bind(null, key), order: saveDraftPhotoOrder.bind(null, key), remove: deleteDraftPhoto.bind(null, key) }}
      choices={{ propertyTypes: PROPERTY_TYPES, requirements: SHOWING_REQUIREMENTS, contactTypes: SHOWING_CONTACT_TYPES, lockBoxTypes: LOCK_BOX_TYPES }}
      mapConfig={getMapConfig()}
    />
  );
}
