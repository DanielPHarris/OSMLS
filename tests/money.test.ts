/* Amounts of money: counted to the cent as written, for the list, close and original list prices alike. */
import { expect, it } from "vitest";
import { money } from "../src/lib/listing-input";

const price = money("Price");
const read = (v: unknown) => {
  const result = price.safeParse(v);
  return result.success ? result.data : result.error.issues[0].message;
};

it("takes an amount to the cent, written as text or given as a number", () => {
  expect(["500000", "50000.50", ".5", "500000.100", "150000000.02", 500000, 150000000.02, " 12.3 "].map(read)).toEqual([500000, 50000.5, 0.5, 500000.1, 150000000.02, 500000, 150000000.02, 12.3]);
});

it("refuses an amount finer than a cent, which storing would round to nothing or to what is already there", () => {
  for (const finer of ["0.001", "500000.001", "0.000000001", 0.000000001, 1e-9, 500000.001]) expect(read(finer)).toBe("Price can have at most two decimal places.");
});

it("refuses what is not a plain amount, nothing, and too much", () => {
  for (const not of ["abc", "", "-5", "1e6", "$5", "5,000", null, undefined, NaN, Infinity]) expect(read(not)).toBe("Price must be a number.");
  expect(read("0")).toBe("Price must be greater than zero.");
  expect(read("0.00")).toBe("Price must be greater than zero.");
  expect(read("100000000000")).toBe("Price is too large.");
});
