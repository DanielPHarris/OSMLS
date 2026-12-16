/** Tells the owner of a search that it asks about a field no longer in use. It still asks, so it finds what it always did. */
export function RetiredFieldsNotice({ retired }: { retired: string[] }) {
  if (retired.length === 0) return null;
  return (
    <p role="status" className="mt-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900" data-testid="retired-fields">
      This search asks about {retired.length === 1 ? "a field that is" : "fields that are"} no longer in use: {retired.join(", ")}. It
      still finds listings answered before, and new listings are not asked.
    </p>
  );
}
