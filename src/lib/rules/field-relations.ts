import { sql, type SQL } from "drizzle-orm";
import { property } from "../../db/schema";
import { answersOf, type Answer, type Answers } from "../listing-fields";

/*
 * Rules that tie listing fields to each other. A field on its own is only a
 * description (src/lib/listing-fields.ts); these are the ones that need code,
 * and this is the one place that names described fields.
 *
 * A rule looks only at what was answered. It never fills an answer in, and
 * never asks for one the form does not.
 */

const BATHROOM_KINDS = ["BathroomsFull", "BathroomsThreeQuarter", "BathroomsHalf", "BathroomsOneQuarter"] as const;

const FEES = [
  { fee: "AssociationFee", frequency: "AssociationFeeFrequency" },
  { fee: "AssociationFee2", frequency: "AssociationFee2Frequency" },
] as const;

/** Payments a year. A frequency that is not here cannot be compared by the month, so dues paid that way are unknown to a search. */
const PAYMENTS_A_YEAR: Readonly<Record<string, number>> = { Monthly: 12, Quarterly: 4, "Semi-Annually": 2, Annually: 1 };

/** What is wrong between the answers, by the field to correct. `asked` says whether the form asks a field of this property type. */
export function relationErrors(answers: Answers, totalBathrooms: number | null, asked: (name: string) => boolean): Record<string, string> {
  const errors: Record<string, string> = {};

  const counts = BATHROOM_KINDS.map((k) => answers[k]).filter((n): n is number => typeof n === "number");
  if (counts.length > 0 && totalBathrooms !== null) {
    const sum = counts.reduce((a, b) => a + b, 0);
    if (sum > totalBathrooms) errors.BathroomsTotalInteger = `The bathrooms listed by type come to ${sum}, which is more than the total of ${totalBathrooms}.`;
    else if (counts.length === BATHROOM_KINDS.length && sum < totalBathrooms)
      errors.BathroomsTotalInteger = `The bathrooms listed by type come to ${sum}, but the total is ${totalBathrooms}. Correct one of them, or leave blank any type you are not sure of.`;
  }

  const given = (name: string) => answers[name] !== undefined;
  if (answers.AssociationYN === false && FEES.some((f) => given(f.fee) || given(f.frequency)))
    errors.AssociationYN = "This says there is no association, but a fee is filled in. Answer yes, or clear the fees.";
  for (const { fee, frequency } of FEES) {
    const amount = answers[fee];
    if (typeof amount === "number" && amount > 0 && !given(frequency) && asked(frequency)) errors[frequency] = "Say how often this fee is paid.";
    if (!given(fee) && given(frequency) && asked(fee)) errors[fee] = "Enter the fee, or clear how often it is paid.";
  }
  if (given("AssociationFee2") && !given("AssociationFee") && asked("AssociationFee")) errors.AssociationFee = "Enter the first fee before the second.";
  return errors;
}

// ---- Association dues by the month ----

/** What a fee comes to in a year, in whole cents so that nothing is lost, or null where that is not known. */
const centsAYear = (amount: Answer | undefined, frequency: Answer | undefined): number | null => {
  if (typeof amount !== "number") return null;
  if (amount === 0) return 0;
  const payments = typeof frequency === "string" && Object.hasOwn(PAYMENTS_A_YEAR, frequency) ? PAYMENTS_A_YEAR[frequency] : undefined;
  return payments === undefined ? null : Math.round(amount * 100) * payments;
};

/**
 * What a listing's reported association fees come to a month, or null where that
 * is not known. No association is nothing to pay. A second fee that was not
 * reported adds nothing, so this is the total of what was reported, not a
 * promise that there is no more.
 *
 * The year's fees are added up before dividing, and half a cent rounds up, here
 * and in monthlyDuesSql alike: a search must find a listing at the figure shown
 * on it.
 */
export function monthlyDues(listing: { OsmlsLocalFields: unknown }): number | null {
  const a = answersOf(listing);
  if (a.AssociationYN === false) return 0;
  const first = centsAYear(a.AssociationFee, a.AssociationFeeFrequency);
  const second = a.AssociationFee2 === undefined ? 0 : centsAYear(a.AssociationFee2, a.AssociationFee2Frequency);
  return first === null || second === null ? null : Math.floor((first + second + 6) / 12) / 100;
}

/** The same figure in the database, for searching. Null, and so never a match, where it is not known. */
export function monthlyDuesSql(): SQL<number | null> {
  const text = (name: string) => sql`(${property.OsmlsLocalFields} ->> ${name}::text)`;
  const one = ({ fee, frequency }: (typeof FEES)[number]) => {
    const payments = sql.join(Object.entries(PAYMENTS_A_YEAR).map(([name, n]) => sql`when ${name}::text then ${n}::numeric`), sql` `);
    return sql`(case when ${text(fee)}::numeric = 0 then 0 else ${text(fee)}::numeric * (case ${text(frequency)} ${payments} end) end)`;
  };
  return sql<number | null>`(case when ${text("AssociationYN")} = 'false' then 0 else round((${one(FEES[0])} + (case when ${text(FEES[1].fee)} is null then 0 else ${one(FEES[1])} end)) / 12, 2) end)`;
}
