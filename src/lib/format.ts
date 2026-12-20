const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const dateTimes = new Map<string, Intl.DateTimeFormat>();
const dateOnly = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export const formatMoney = (n: number | null | undefined) => (n == null ? "—" : money.format(n));
/**
 * A moment, in a time zone that has to be named: the server's own is nobody's, and
 * in Docker is UTC. Screens and emails use the MLS's, through mlsTimes. History is
 * an audit record, so a time always says which zone it is in.
 */
export function formatDateTime(d: Date, timeZone: string): string {
  let format = dateTimes.get(timeZone);
  if (!format) dateTimes.set(timeZone, (format = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })));
  return format.format(d);
}
export const formatDate = (iso: string | null | undefined) => (iso ? dateOnly.format(new Date(`${iso}T00:00:00Z`)) : "—");

export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null) return "—";
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const FILE_TYPE_NAMES: Record<string, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPEG",
  "image/png": "PNG",
};
export const formatFileType = (mime: string) => FILE_TYPE_NAMES[mime] ?? mime;

const MONEY_FIELDS = new Set(["ListPrice", "ClosePrice", "OriginalListPrice"]);
/** Show a stored history value the way a person would write it. */
export function formatHistoryValue(field: string, value: string | null): string {
  if (value == null || value === "") return "—";
  if (MONEY_FIELDS.has(field)) return formatMoney(Number(value));
  return value;
}

/** "ListPrice" -> "List Price" */
export const fieldLabel = (field: string) =>
  field === "OsmlsRelistingLink" ? "Earlier listing" : field === "OsmlsBuyerRepresentation" ? "Buyer Represented By" : field === "OsmlsPosition" ? "Position" : field === "OsmlsAssistant" ? "Assistant" : field === "OsmlsBrokerageKey" ? "Brokerage" : field === "ListAgentKey" ? "Listing Agent" : field === "ListOfficeKey" ? "Listing Office" : field.replace(/([a-z])([A-Z])/g, "$1 $2");
