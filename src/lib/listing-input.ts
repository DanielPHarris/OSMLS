import { z } from "zod";
import {
  BUYER_REPRESENTATIONS,
  LOCK_BOX_TYPES,
  MULTI_VALUE_SEPARATOR,
  PROPERTY_TYPES,
  SEEN_BY,
  SHOWING_CONTACT_TYPES,
  SHOWING_REQUIREMENTS,
  STANDARD_STATUSES,
} from "./lookups";
import { isCalendarDate } from "./validation";
import {
  EARLIEST_YEAR_BUILT,
  POSTAL_CODE_PATTERN,
  STATE_OR_PROVINCE_PATTERN,
  hasRooms,
} from "./rules/local";

const blankToNull = (v: unknown) => (v == null || (typeof v === "string" && v.trim() === "") ? null : v);
const trimmed = (v: unknown) => (typeof v === "string" ? v.trim() : v);

const requiredText = (label: string, max = 200) =>
  z.preprocess(trimmed, z.string({ error: `${label} is required.` }).min(1, `${label} is required.`).max(max));
const optionalText = (max = 200) => z.preprocess(blankToNull, z.preprocess(trimmed, z.string().max(max)).nullable());
const isoDate = (label: string) =>
  z
    .string({ error: `${label} is required.` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be a date.`)
    .refine(isCalendarDate, `${label} must be a real date.`);

/**
 * An amount of money, stored to the cent. Its decimal places are counted in
 * what was written, before it becomes a number: arithmetic on the number
 * cannot tell 150,000,000.02 from a finer amount, or a billionth from nothing.
 * An amount finer than a cent is refused, since storing it would round it: to
 * zero, or to what is already there.
 */
export const money = (label: string) =>
  z.unknown().transform((v, ctx): number => {
    const fail = (message: string) => {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    };
    const written = typeof v === "number" ? (Number.isFinite(v) && Number(v.toFixed(2)) === v ? v.toFixed(2) : Number.isFinite(v) ? "0.001" : "") : typeof v === "string" ? v.trim() : "";
    if (!/^(\d+\.?\d*|\.\d+)$/.test(written)) return fail(`${label} must be a number.`);
    if ((written.split(".")[1] ?? "").replace(/0+$/, "").length > 2) return fail(`${label} can have at most two decimal places.`);
    const amount = Number(written);
    if (!(amount > 0)) return fail(`${label} must be greater than zero.`);
    if (amount > 99_999_999_999) return fail(`${label} is too large.`);
    return amount;
  });

const multiChoice = (label: string, allowed: readonly string[]) =>
  z.preprocess(
    (v) => {
      const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(MULTI_VALUE_SEPARATOR) : [];
      return [...new Set(list.map((x) => String(x).trim()).filter(Boolean))];
    },
    z.array(z.string().refine((x) => allowed.includes(x), `${label} has a choice that is not allowed.`)),
  );

// Stored to six decimal places, which is about ten centimetres.
const coordinate = (label: string, limit: number) =>
  z.preprocess(
    blankToNull,
    z.coerce
      .number({ error: `${label} must be a number.` })
      .min(-limit, `${label} must be between -${limit} and ${limit}.`)
      .max(limit, `${label} must be between -${limit} and ${limit}.`)
      .transform((n) => Math.round(n * 1e6) / 1e6)
      .nullable(),
  );

// Blank is blank, never 0. Whether blank will do depends on the property type, below.
const roomCount = (label: string) =>
  z.preprocess(
    blankToNull,
    z.coerce
      .number({ error: `${label} must be a number.` })
      .int(`${label} must be a whole number.`)
      .min(0, `${label} cannot be negative.`)
      .max(99)
      .nullable(),
  );

export const listingInputSchema = z
  .object({
    StandardStatus: z.enum(STANDARD_STATUSES, { error: "Choose a status." }),
    PropertyType: z.enum(PROPERTY_TYPES, { error: "Choose a property type." }),
    ListPrice: money("List price"),
    ListingContractDate: isoDate("Listing contract date"),
    StreetNumber: requiredText("Street number", 20),
    StreetName: requiredText("Street name"),
    UnitNumber: optionalText(20),
    City: requiredText("City"),
    CountyOrParish: optionalText(80),
    ParcelNumber: optionalText(50),
    StateOrProvince: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
      z.string().regex(STATE_OR_PROVINCE_PATTERN, "Use the two-letter state code."),
    ),
    PostalCode: z.preprocess(
      trimmed,
      z.string().regex(POSTAL_CODE_PATTERN, "Use a five-digit ZIP code, or ZIP+4."),
    ),
    BedroomsTotal: roomCount("Bedrooms"),
    BathroomsTotalInteger: roomCount("Bathrooms"),
    LivingArea: z.preprocess(
      blankToNull,
      z.coerce.number().int("Living area must be a whole number.").positive("Living area must be greater than zero.").nullable(),
    ),
    LotSizeAcres: z.preprocess(
      blankToNull,
      z.coerce.number().min(0, "Lot size cannot be negative.").max(999_999).nullable(),
    ),
    YearBuilt: z.preprocess(
      blankToNull,
      z.coerce
        .number()
        .int("Year built must be a whole number.")
        .min(EARLIEST_YEAR_BUILT, `Year built must be ${EARLIEST_YEAR_BUILT} or later.`)
        .max(new Date().getFullYear() + 2, "Year built is too far in the future.")
        .nullable(),
    ),
    PublicRemarks: optionalText(4000),
    ShowingInstructions: optionalText(4000),
    ShowingRequirements: multiChoice("Showing requirements", SHOWING_REQUIREMENTS),
    ShowingContactName: optionalText(40),
    ShowingContactPhone: optionalText(16),
    ShowingContactType: multiChoice("Showing contact type", SHOWING_CONTACT_TYPES),
    LockBoxType: multiChoice("Lockbox type", LOCK_BOX_TYPES),
    LockBoxLocation: optionalText(255),
    Latitude: coordinate("Latitude", 90),
    Longitude: coordinate("Longitude", 180),
    ClosePrice: z.preprocess(blankToNull, money("Close price").nullable()),
    CloseDate: z.preprocess(
      blankToNull,
      isoDate("Close date").nullable(),
    ),
    // The date the listing agreement ends. Confidential, and kept apart from the listing (schema.ts, OsmlsListingAgreement).
    ExpirationDate: z.preprocess(blankToNull, isoDate("Expiration date").nullable()).optional(),
    // The buyer's side of a sale. Which of the three below it needs depends on this answer; the others are set aside.
    OsmlsBuyerRepresentation: z.preprocess(blankToNull, z.enum(BUYER_REPRESENTATIONS, { error: "Choose who represented the buyer." }).nullable()).optional(),
    // An agent of this MLS, by member ID. The entry form offers "Name, Office (ID)" and the ID is read from the end.
    BuyerAgentMemberId: z.preprocess(blankToNull, z.preprocess((v) => (typeof v === "string" ? (/\(([^()]+)\)\s*$/.exec(v)?.[1] ?? v).trim() : v), z.string().max(60)).nullable()).optional(),
    BuyerAgentFullName: optionalText(150).optional(),
    BuyerOfficeName: optionalText(150).optional(),
    // The seller's instructions on who sees the listing. Not said, each stays as it is: for a new listing, seen by everyone, address shown.
    // Whether "Listing brokerage only" may be chosen is the MLS's setting, asked when the listing is saved (listings.ts).
    OsmlsSeenBy: z.preprocess(blankToNull, z.enum(SEEN_BY, { error: "Choose who the listing is seen by." }).nullable()).optional(),
    // Asked when a listing is filed for its brokerage alone: that the seller has signed that instruction. Not kept as a
    // field of the listing: the change to who sees it, by whom and when, is the record.
    OsmlsSellerSignedInstruction: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.unknown()).transform((v) => v === "yes" || v === "true" || v === true).optional(),
    InternetAddressDisplayYN: z
      .preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.union([z.literal(""), z.literal("yes"), z.literal("no"), z.literal("true"), z.literal("false"), z.boolean(), z.null()], { error: "Say yes or no to showing the address publicly." }))
      .transform((v) => (v === "yes" || v === "true" || v === true ? true : v === "no" || v === "false" || v === false ? false : null))
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (v.StandardStatus === "Closed") {
      if (v.ClosePrice == null)
        ctx.addIssue({ code: "custom", path: ["ClosePrice"], message: "A closed listing needs a close price." });
      if (v.CloseDate == null)
        ctx.addIssue({ code: "custom", path: ["CloseDate"], message: "A closed listing needs a close date." });
    } else {
      if (v.ClosePrice != null)
        ctx.addIssue({ code: "custom", path: ["ClosePrice"], message: "Close price applies only to closed listings." });
      if (v.CloseDate != null)
        ctx.addIssue({ code: "custom", path: ["CloseDate"], message: "Close date applies only to closed listings." });
      if (v.OsmlsBuyerRepresentation != null)
        ctx.addIssue({ code: "custom", path: ["OsmlsBuyerRepresentation"], message: "The buyer's side applies only to closed listings." });
    }
    if (v.OsmlsBuyerRepresentation === "Agent of this MLS" && v.BuyerAgentMemberId == null)
      ctx.addIssue({ code: "custom", path: ["BuyerAgentMemberId"], message: "Choose the buyer's agent." });
    if (v.OsmlsBuyerRepresentation === "Agent outside this MLS") {
      if (v.BuyerAgentFullName == null) ctx.addIssue({ code: "custom", path: ["BuyerAgentFullName"], message: "Enter the buyer's agent's name." });
      if (v.BuyerOfficeName == null) ctx.addIssue({ code: "custom", path: ["BuyerOfficeName"], message: "Enter the buyer's agent's office." });
    }
    if (hasRooms(v.PropertyType)) {
      if (v.BedroomsTotal == null) ctx.addIssue({ code: "custom", path: ["BedroomsTotal"], message: "Bedrooms is required. Enter 0 if there are none." });
      if (v.BathroomsTotalInteger == null) ctx.addIssue({ code: "custom", path: ["BathroomsTotalInteger"], message: "Bathrooms is required. Enter 0 if there are none." });
    }
    if ((v.Latitude == null) !== (v.Longitude == null)) {
      const missing = v.Latitude == null ? "Latitude" : "Longitude";
      ctx.addIssue({
        code: "custom",
        path: [missing],
        message: "A location needs both latitude and longitude. Fill in both, or clear both.",
      });
    }
    if (v.ExpirationDate != null && v.ExpirationDate <= v.ListingContractDate)
      ctx.addIssue({ code: "custom", path: ["ExpirationDate"], message: "Expiration date must be after the listing contract date." });
    if (v.CloseDate != null && v.CloseDate < v.ListingContractDate)
      ctx.addIssue({ code: "custom", path: ["CloseDate"], message: "Close date cannot be before the listing contract date." });
  });

export type ListingInput = z.infer<typeof listingInputSchema>;

/**
 * Dates that cannot be later than today. `today` is the date in the MLS's own
 * time zone, never the server's: in the evening the two can differ by a day.
 */
export function datesInFuture(v: Pick<ListingInput, "ListingContractDate" | "CloseDate">, today: string): FieldErrors {
  return {
    ...(v.ListingContractDate > today ? { ListingContractDate: "Listing contract date cannot be in the future." } : {}),
    ...(v.CloseDate != null && v.CloseDate > today ? { CloseDate: "Close date cannot be in the future." } : {}),
  };
}
export type FieldErrors = Record<string, string>;

/** Validate raw form values. Returns either clean data or one message per field. */
export function parseListingInput(
  raw: Record<string, unknown>,
): { ok: true; data: ListingInput } | { ok: false; errors: FieldErrors } {
  const result = listingInputSchema.safeParse(raw);
  if (result.success) {
    // The answer to who represented the buyer decides which of the rest count. What does not apply is dropped, not refused.
    const who = result.data.OsmlsBuyerRepresentation ?? null;
    return {
      ok: true,
      data: {
        ...result.data,
        OsmlsBuyerRepresentation: who,
        OsmlsSeenBy: result.data.OsmlsSeenBy ?? null,
        OsmlsSellerSignedInstruction: result.data.OsmlsSellerSignedInstruction ?? false,
        InternetAddressDisplayYN: result.data.InternetAddressDisplayYN ?? null,
        BuyerAgentMemberId: who === "Agent of this MLS" ? (result.data.BuyerAgentMemberId ?? null) : null,
        BuyerAgentFullName: who === "Agent outside this MLS" ? (result.data.BuyerAgentFullName ?? null) : null,
        BuyerOfficeName: who === "Agent outside this MLS" ? (result.data.BuyerOfficeName ?? null) : null,
      },
    };
  }
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const field = String(issue.path[0] ?? "form");
    errors[field] ??= issue.message;
  }
  return { ok: false, errors };
}
