import type { FieldDefinition } from "@/lib/listing-fields";

/*
 * Described listing fields on the page. These draw a field from its
 * description and know kinds of field, never a particular one.
 */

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

/** One field on the search form. `value` reads what the address asked for by name. */
export function FieldCriterionInput({ field, value }: { field: FieldDefinition; value: (name: string) => string | undefined }) {
  if (field.kind === "boolean" || field.kind === "choice") {
    const name = `${field.name}.is`;
    const options = field.kind === "boolean" ? [["yes", "Yes"], ["no", "No"]] : field.choices.map((c) => [c, c]);
    return (
      <label className="label">
        {field.label}
        <select name={name} defaultValue={value(name) ?? ""} className="field">
          <option value="">Any</option>
          {options.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const end = (which: "min" | "max", word: string) => {
    const name = `${field.name}.${which}`;
    return (
      <label className="text-xs text-muted">
        {word}
        <input name={name} defaultValue={value(name)} inputMode="decimal" className="field" aria-label={`${field.label}, ${word.toLowerCase()}`} />
      </label>
    );
  };
  return (
    <fieldset>
      <legend className="label">{field.label}</legend>
      <div className="grid grid-cols-2 gap-2">
        {end("min", "At least")}
        {end("max", "At most")}
      </div>
    </fieldset>
  );
}
