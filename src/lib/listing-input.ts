import { z } from "zod";
import {
  LOCK_BOX_TYPES,
  PROPERTY_TYPES,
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
const today = () => new Date().toISOString().slice(0, 10);

/** Separates the chosen values of a multiple-choice field when it travels as one string. */
export const MULTI_VALUE_SEPARATOR = "|";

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
    ListPrice: z.coerce
      .number({ error: "List price must be a number." })
      .positive("List price must be greater than zero.")
      .max(99_999_999_999, "List price is too large."),
    ListingContractDate: isoDate("Listing contract date").refine(
      (s) => s <= today(),
      "Listing contract date cannot be in the future.",
    ),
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
    ClosePrice: z.preprocess(
      blankToNull,
      z.coerce.number().positive("Close price must be greater than zero.").max(99_999_999_999).nullable(),
    ),
    CloseDate: z.preprocess(
      blankToNull,
      isoDate("Close date")
        .refine((s) => s <= today(), "Close date cannot be in the future.")
        .nullable(),
    ),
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
    if (v.CloseDate != null && v.CloseDate < v.ListingContractDate)
      ctx.addIssue({ code: "custom", path: ["CloseDate"], message: "Close date cannot be before the listing contract date." });
  });

export type ListingInput = z.infer<typeof listingInputSchema>;
export type FieldErrors = Record<string, string>;

/** Validate raw form values. Returns either clean data or one message per field. */
export function parseListingInput(
  raw: Record<string, unknown>,
): { ok: true; data: ListingInput } | { ok: false; errors: FieldErrors } {
  const result = listingInputSchema.safeParse(raw);
  if (result.success) return { ok: true, data: result.data };
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const field = String(issue.path[0] ?? "form");
    errors[field] ??= issue.message;
  }
  return { ok: false, errors };
}
