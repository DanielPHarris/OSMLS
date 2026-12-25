/*
 * Passwords known from data breaches, or too obvious to allow, that are long
 * enough to pass the length rule.
 *
 * Nothing a member types is sent anywhere to be checked: the list ships with
 * OSMLS. It holds the first 16 hex characters of the SHA-256 of each password
 * in lower case, not the passwords.
 *
 * NOT YET THE REAL LIST. These few were written by hand so the check can be
 * built and tested. The published list that replaces them is chosen, and
 * fetched, only with the owner's approval.
 */
export const BREACHED_PASSWORD_MARKS: ReadonlySet<string> = new Set([
  "2e2b24f8ee40bb84",
  "139102cfdc7c9359",
  "e27a7686b8028cfe",
  "7a51d064a1a216a6",
  "c91286e1aa92ccbb",
  "ed0d153323609350",
  "ef2df0b539c6c23d",
  "d3447652bb8a5fbb",
  "565881db2cc09de0",
  "4b7eda6c75f62f94",
  "f39dac6cbaba535e",
  "41c7760c50efde99",
  "aafeeba6959ebeeb",
  "cbe6beb26479b568",
  "14bdcd6fd64180af",
  "14bbe3f72648c8dc",
  "5af9af63c3d67ede",
  "139ce2bd881f341f",
  "1f6e093f4ccaf506",
  "bea0ebd25248040a",
]);
