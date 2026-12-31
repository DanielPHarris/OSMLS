/*
 * Fair-housing reminders: wording in a listing's remarks that describes who
 * should live in a home, as opposed to the home.
 *
 * This is advice to the person writing. It reads remarks for a short list of
 * common wordings and points each one out, quoting it, with a reason and
 * something to write instead. It blocks nothing and records nothing.
 *
 * What it is not: a judgment that a listing complies with the law. It knows
 * eleven kinds of plain statement. It does not understand meaning, so wording
 * it has no rule for passes without a word, and silence from it clears nothing.
 * docs/administration.md says so to the MLS.
 *
 * How the rules are written:
 *   - Each looks for a short sequence of words, never a single word, because
 *     the law concerns statements about people. "No children" is one;
 *     "children's pool" is not.
 *   - An exception cancels only the match it touches: a people word that
 *     describes a thing (THING), a list that welcomes everyone, an amenity.
 *   - One exception belongs to the whole remark: a community for older persons,
 *     stated in words, may lawfully say it has no children. A bare "55+" or
 *     "62" is a number, as in "55+ acres" or "62 apartments", and excuses
 *     nothing.
 *   - When in doubt, no reminder.
 *
 * tests/fair-housing.test.ts holds a sentence both ways for every rule and
 * every exception. Change a rule and its sentences together.
 */

/**
 * How a remarks box is read on a page where the reminders are on: by the rules
 * below, in the browser, or by the MLS's AI provider (fair-housing-ai.ts), named
 * so that the writer can be told who reads what they type. `listing` is the
 * listing whose remarks they are, or null on a draft: a reading is only given
 * to someone who may write there.
 */
export type RemarksReader = { reader: "rules" } | { reader: "ai"; provider: string; listing: string | null };

export type Reminder = {
  /** Which of the eleven rules, 1 to 11. */
  rule: number;
  /** The writer's own words, as typed. */
  phrase: string;
  start: number;
  end: number;
  /** Why it may matter, and what to write instead where there is something better. */
  message: string;
};

// A people word describing a thing: followed by a possessive, or straight onto a property word.
const PROP = "(?:pool|playroom|playground|play\\s+area|room|rooms|suite|quarters|cave|vanity|vanities|center|centre|nook|closets?|locker|grill|griddle|wing|park|menu|bedroom|bath|bathroom|lounge|area|club|parking|desk|den|loft|space|height|home|house)";
const THING = `(?!')(?![-\\s]\\s*${PROP}\\b)`;

const KIDS = "(?:(?:famil(?:y|ies)\\s+with\\s+)?(?:small\\s+|young\\s+)?(?:children|kids)|child|kid|babies|infants|toddlers|teens|teenagers|little\\s+ones)";
const RELIGION_PEOPLE = "(?:christians|muslims|jews|catholics|hindus|mormons|buddhists)";
const RELIGION = "(?:christian|muslim|jewish|catholic|hindu|mormon|buddhist)";
const ORIGIN_PEOPLE = "(?:whites|blacks|asians|hispanics|latinos|mexicans|foreigners|immigrants)";
const ORIGIN = "(?:white|black|asian|hispanic|latino|latina|mexican|american|chinese|indian|korean)";
const NATIONALITY = "(?:irish|italian|polish|german|puerto\\s+rican|greek|russian|vietnamese|filipino)";
const HOUSEHOLD = "(?:tenants?|renters?|applicants?|buyers?|famil(?:y|ies)|couples?|households?|residence|landlords?|owners?)";
const PERSON = "(?:persons?|individuals?|tenants?|adults?|couples?|renters?|buyers?)";
const AREA = "(?:neighbou?rhood|area|community|block|street|residents|neighbou?rs|families|people|town|population)";
const LANGUAGE = "(?:english|spanish|chinese|mandarin|cantonese|korean|vietnamese|russian|arabic|french|german|portuguese|tagalog|hindi|japanese|polish)";
const SECTION_8 = "(?:section|sec\\.?)\\s*8";
const VOUCHERS = `(?:${SECTION_8}(?:\\s+housing)?|housing\\s+vouchers?|rental\\s+vouchers?|vouchers?|housing\\s+assistance|housing\\s+choice|hud(?:\\s+vash)?|dss|subsid(?:y|ies))`;
const ANIMALS = "(?:service\\s+(?:animals?|dogs?)|emotional\\s+support\\s+(?:animals?|dogs?)|assistance\\s+animals?|esas?\\b)";
const PREFERRED = "(?:preferred|pref\\b)";
const NOT_ALLOWED = "(?:are\\s+|is\\s+)?(?:not\\s+(?:allowed|permitted|welcome|accepted)|prohibited)";
const SUITS = "(?:perfect|ideal|great|best\\s+suited|well\\s+suited|suited)\\s+(?:(?:space|unit|apartment|home|place|size|fit|choice|option)\\s+)?for\\s+(?:an?\\s+|the\\s+)?";
const OLDER_HOUSING = "(?:community|communities|living|housing|apartments|complex|building|park|resort|village|development|subdivision|neighbou?rhood|facility)";

const CHILDREN = "may tell families with children they are not welcome. If this is a 55+ or 62+ community, say that instead.";
const NOT_FOR_FAMILIES = "may suggest that families with children are less welcome. Consider describing what makes the home appealing, such as single-level living or a low-maintenance yard.";
const WHO_IT_SUITS = "describes who the home suits. Consider describing the home itself, such as the number of bedrooms or a fenced yard.";
const BY_RELIGION = "describes people by religion, which fair housing law protects. A nearby place of worship can be named as a landmark.";
const BY_ORIGIN = "describes people by race, color or national origin, which fair housing law protects.";
const WHO_LIVES_NEARBY = "describes the people who live nearby. Consider describing the location, such as nearby shops, parks or transit.";
const BY_AGE_OR_MARRIAGE = "limits who may live here by age or marital status, which many states protect. If this is a 55+ or 62+ community, say so.";

/** Rule 2, where it says who a home is perfect, ideal or great for. These have exceptions of their own. */
const SUITS_SOMEONE = "suits";

type Rule = { rule: number; kind?: typeof SUITS_SOMEONE; pattern: string; says: string };

const RULES: Rule[] = [
  // 1. Children excluded.
  { rule: 1, pattern: `\\bno\\s+${KIDS}\\b${THING}`, says: CHILDREN },
  { rule: 1, pattern: `\\b${KIDS}\\b${THING}\\s+${NOT_ALLOWED}`, says: CHILDREN },
  { rule: 1, pattern: `\\bno\\s+[\\w-]+(?:\\s+[\\w-]+)?(?:\\s*,\\s*[\\w-]+(?:\\s+[\\w-]+)?){0,3}\\s*,?\\s+(?:or|and|nor)\\s+${KIDS}\\b${THING}`, says: CHILDREN },
  { rule: 1, pattern: `\\b(?:do|does|will|can)\\s*(?:not|n't)\\s+(?:allow|accept|permit|rent\\s+to)\\s+${KIDS}\\b${THING}`, says: CHILDREN },
  { rule: 1, pattern: `\\bnot\\s+(?:\\w+\\s+){0,2}?(?:suitable|ideal|appropriate|recommended|suited)\\s+for\\s+(?:\\w+\\s+){0,2}?${KIDS}\\b${THING}`, says: CHILDREN },
  { rule: 1, pattern: `\\badults\\s+only\\b|\\badult\\s+(?:building|community|living|complex)\\b|\\b(?:child|kid)[-\\s]free\\b`, says: CHILDREN },

  // 2. Wording that says who the home suits.
  {
    rule: 2,
    kind: SUITS_SOMEONE,
    pattern: `${SUITS}(?:\\w+\\s+){0,2}?(?:mature\\b|retired\\b|retirees?\\b|empty[-\\s]nesters?\\b|newlyweds?\\b|young\\s+professionals?\\b|(?:a\\s+)?single\\s+person\\b|singles\\b|(?:\\w+\\s+)?couples?\\b(?!\\s+of)|students\\s+or\\s+young\\s+professionals\\b)`,
    says: NOT_FOR_FAMILIES,
  },
  { rule: 2, kind: SUITS_SOMEONE, pattern: `${SUITS}(?:\\w+\\s+){0,2}?famil(?:y|ies)\\b${THING}`, says: WHO_IT_SUITS },
  { rule: 2, pattern: `\\bfor\\s+(?:an?\\s+)?single\\s+person\\s+or\\s+(?:even\\s+)?(?:an?\\s+)?couple\\b`, says: NOT_FOR_FAMILIES },
  { rule: 2, pattern: `\\bmature\\s+${PERSON}\\b`, says: NOT_FOR_FAMILIES },
  { rule: 2, pattern: `\\b(?:seeking|looking\\s+for)\\s+an?\\s+(?:quiet|mature)(?:\\s+and\\s+(?:quiet|mature))?\\s+${PERSON}\\b`, says: NOT_FOR_FAMILIES },

  // 3. Religion.
  { rule: 3, pattern: `\\b(?:no|only)\\s+${RELIGION_PEOPLE}\\b|\\b${RELIGION_PEOPLE}\\s+(?:only|${PREFERRED}|wanted)\\b|\\b${RELIGION_PEOPLE}\\s+${NOT_ALLOWED}`, says: BY_RELIGION },
  { rule: 3, pattern: `\\b${RELIGION}\\s+(?:${HOUSEHOLD}|home)\\b(?!\\s+(?:services|center|school))`, says: BY_RELIGION },

  // 4. Race, color and national origin. A plain "white home" is a color; "white household" is not.
  { rule: 4, pattern: `\\b(?:no|only)\\s+${ORIGIN_PEOPLE}\\b|\\b${ORIGIN_PEOPLE}\\s+(?:only|${PREFERRED})\\b|\\b${ORIGIN_PEOPLE}\\s+${NOT_ALLOWED}`, says: BY_ORIGIN },
  {
    rule: 4,
    pattern: `\\b${ORIGIN}\\s+${HOUSEHOLD}\\b(?![-\\s](?:room|home|house|insurance|restaurant|owned|run|operated|business|bakery|market|style|recipes?)\\b)|\\bwhite\\s+private\\s+home\\b|\\bwhite\\s+household\\b`,
    says: BY_ORIGIN,
  },

  // 5. Who lives nearby. "All-American" is an award or a style.
  { rule: 5, pattern: `\\b(?!all[-\\s]american)(?:mostly|mainly|predominantly|all|majority|historically)\\s+(?:${ORIGIN}|${RELIGION}|${NATIONALITY})\\b(?=\\s+${AREA}\\b|\\s*(?:[.!?;,]|$))`, says: WHO_LIVES_NEARBY },
  { rule: 5, pattern: `\\bneighbou?rs\\s+are\\s+(?:all\\s+|mostly\\s+|mainly\\s+)?(?:${ORIGIN}|${RELIGION}|${NATIONALITY})\\b`, says: WHO_LIVES_NEARBY },
  { rule: 5, pattern: `\\ban?\\s+(?!all[-\\s]american)(?:\\w+\\s+)?(?:${ORIGIN}|${RELIGION}|${NATIONALITY})\\s+(?:community|neighbou?rhood|area)\\b(?!\\s+cent)`, says: WHO_LIVES_NEARBY },

  // 6. Language asked of the buyer or tenant. A language the agent or staff speak is a service.
  {
    rule: 6,
    pattern: `\\bmust\\s+speak\\s+${LANGUAGE}\\b|\\b${LANGUAGE}\\s+speakers?\\s+(?:only|${PREFERRED})\\b|\\b${LANGUAGE}[-\\s]speaking\\s+(?:tenants?|buyers?|renters?|applicants?|only)\\b|\\bfluent\\s+in\\s+${LANGUAGE}\\s+(?:required|${PREFERRED})\\b`,
    says: "may exclude people by national origin, which fair housing law protects.",
  },

  // 7. Sex. Not where living space is shared: see SHARED_LIVING.
  {
    rule: 7,
    pattern: `\\bno\\s+(?:men|women|males|females)\\b${THING}|\\b(?:men|women|males|females|ladies|gentlemen)\\s+(?:only|${PREFERRED})\\b|\\b(?:female|male)\\s+(?:tenants?|renters?|applicants?|roommates?)\\s+(?:only|${PREFERRED}|wanted)\\b`,
    says: "limits who may live here by sex. This is generally allowed only where living space is shared.",
  },

  // 8. Disability. A fact about the property, such as "no elevator", is not this.
  {
    rule: 8,
    pattern: `\\bno\\s+(?:wheelchairs?|disabled|handicapped)\\b(?!\\s+(?:parking|access|accessible|ramp|bathroom|entrance))|\\bnot\\s+(?:suitable|appropriate)\\s+for\\s+(?:the\\s+)?(?:disabled|handicapped|wheelchair\\s+users?|anyone\\s+with)\\b|\\bable[-\\s]bodied\\b|\\bmust\\s+be\\s+able\\s+to\\s+(?:climb|walk)\\b`,
    says: "limits people by disability. Consider stating the fact about the property, such as stairs to the entry or no elevator.",
  },

  // 9. Assistance animals refused. "No pets" is not this.
  { rule: 9, pattern: `\\bno\\s+${ANIMALS}|\\b${ANIMALS}\\s+${NOT_ALLOWED}`, says: "refuses assistance animals. They are not pets, and refusing them can be disability discrimination." },

  // 10. Housing vouchers refused. Not a class everywhere, so the reminder says where it varies.
  {
    rule: 10,
    pattern: `\\bno\\s+${VOUCHERS}\\b|\\b${VOUCHERS}\\s+${NOT_ALLOWED}|\\b(?:(?:do|does|will|can|is|are)\\s*(?:not|n't)|cannot|no\\s+longer)\\s+(?:accept(?:ing)?|tak(?:e|ing)|participat(?:e|ing)\\s+in)\\s+(?:\\w+\\s+){0,3}?${VOUCHERS}\\b|\\b(?:not|cannot|can't)\\s+(?:be\\s+)?approved\\s+for\\s+${VOUCHERS}\\b|\\b${VOUCHERS}\\s+(?:is\\s+|are\\s+)?not\\s+available\\b`,
    says: "indicates that housing vouchers are not accepted. Refusing vouchers may be prohibited in your area or under applicable housing program rules. Please review this wording.",
  },

  // 11. Age or marital status as a limit.
  {
    rule: 11,
    pattern: `\\bno\\s+(?:singles|unmarried\\s+couples|students|seniors)\\b|\\b(?:married\\s+couples|singles|seniors)\\s+(?:only|${PREFERRED})\\b|\\b(?:young|older|elderly|retired|married|unmarried)\\s+(?:tenants?|buyers?|couples?|persons?|people)\\s+(?:only|${PREFERRED}|wanted)\\b`,
    says: BY_AGE_OR_MARRIAGE,
  },
];

/** A community for older persons, stated in words. Never the bare number. */
const OLDER_PERSONS = new RegExp(
  `\\b(?:55|62)\\s*(?:(?:\\+|plus|(?:and|or|&)\\s*(?:over|older|up|better))\\s*,?\\s*(?:active[-\\s]adult\\s+|adult\\s+|senior\\s+)?|,?\\s*(?:active[-\\s]adult\\s+|adult\\s+|senior\\s+))${OLDER_HOUSING}\\b` +
    `|\\bover\\s+(?:55|62)\\s+${OLDER_HOUSING}\\b|\\bage[-\\s]restricted\\b|\\bactive[-\\s]adult\\s+${OLDER_HOUSING}\\b|\\bhousing\\s+for\\s+older\\s+persons\\b` +
    `|\\bsenior\\s+(?:living|community|housing|apartments)\\b|\\bindependent\\s+(?:senior\\s+living|living\\s+(?:community|facility|for\\s+seniors))\\b|\\bages?\\s+(?:55|62)\\s*(?:\\+|and\\s+(?:over|older|up))`,
);
/** Wording about age, which a community for older persons may use. Wording about marriage it may not. */
const ABOUT_AGE = /seniors|older|elderly|retired/;
const SHARED_LIVING = /\broommates?\b|\broom\s+for\s+rent\b|\broom\s+in\s+my\s+home\b|\bshared\s+(?:bath|bathroom|kitchen)\b/;

// Rule 2's own exceptions. Each looks only at the sentence the match is in.
const FAMILY_ACTIVITY =
  /for\s+(?:\w+\s+){0,3}?(?:entertaining|hosting|having\s+over|gatherings?|gathering|visiting|enjoying|relaxing|spending\s+time|time)\s+(?:with\s+)?(?:\w+\s+)?famil|famil(?:y|ies)\s+(?:and\s+friends|&\s*(?:amp\s*)?(?:friends|guests)|and\s+guests|fun|dinners?|gatherings?|occasions?|living|time|meals|enjoyment|entertainment|relaxation|recreation|get[-\s]togethers?|to\s+gather|activities|nights?|events|outings|bbqs?|movie|reunions?|holidays)|whole\s+family/;
const AN_AMENITY = /\b(?:areas?|park|picnic|bbq|grills?|lawn|yard|backyard|patio|deck|pool|playground|play[-\s]area|clubhouse|courtyard|garden|space)\s+(?:\w+\s+){0,3}?(?:is|are)\s+(?:\w+\s+){0,2}?(?:perfect|great|ideal)\s+for\s+(?:\w+\s+){0,2}?famil/;
const EVERYONE = /\b(?:everyone|anyone|everybody|all\s+ages|all\s+lifestyles|any\s+lifestyle)\b/;
const FAMILIES = /\bfamil(?:y|ies)\b/;
const NOT_FAMILIES = /\b(?:professionals?|singles?|single\s+person|couples?|students?|individuals?|roommates?|retirees?|empty[-\s]nesters?|seniors?|older\s+adults|newlyweds?)\b/;

/** The sentence a match is in, and never more than 160 characters either side of it. */
function sentenceAround(text: string, start: number, end: number): string {
  const from = Math.max(text.lastIndexOf(".", start - 1), text.lastIndexOf("!", start - 1), text.lastIndexOf(";", start - 1)) + 1;
  const stops = [text.indexOf(".", end), text.indexOf("!", end), text.indexOf(";", end)].filter((at) => at !== -1);
  const to = stops.length ? Math.min(...stops) : text.length;
  return text.slice(Math.max(from, start - 160), Math.min(to, end + 160));
}

/** "Perfect for entertaining family and friends", an amenity that suits families, or a list that welcomes everyone. */
function welcomesEveryone(text: string, start: number, end: number): boolean {
  const sentence = sentenceAround(text, start, end);
  return FAMILY_ACTIVITY.test(sentence) || AN_AMENITY.test(sentence) || EVERYONE.test(sentence) || (FAMILIES.test(sentence) && NOT_FAMILIES.test(sentence));
}

/** Lower case and plain quotation marks, and nothing that changes a length: a match is quoted back from what was typed. */
const plain = (text: string) => text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');

/** Wording in these remarks that a rule covers, in the order written. Empty where there is none. */
export function fairHousingReminders(remarks: string): Reminder[] {
  const text = plain(remarks);
  const olderPersons = OLDER_PERSONS.test(text);
  const sharedLiving = SHARED_LIVING.test(text);
  const found: Reminder[] = [];
  for (const { rule, kind, pattern, says } of RULES) {
    if (olderPersons && (rule === 1 || rule === 2)) continue;
    if (sharedLiving && rule === 7) continue;
    for (const match of text.matchAll(new RegExp(pattern, "g"))) {
      const start = match.index;
      const end = start + match[0].length;
      if (kind === SUITS_SOMEONE && welcomesEveryone(text, start, end)) continue;
      if (rule === 11 && olderPersons && ABOUT_AGE.test(match[0])) continue;
      // A charge "per adult living in the unit" is a fee.
      if (rule === 1 && match[0].startsWith("adult") && /\b(?:per|each)\s+$/.test(text.slice(0, start))) continue;
      // Quoted as typed. (Lower case can change a length in a few alphabets; then the lower-case words are quoted.)
      const phrase = (text.length === remarks.length ? remarks : text).slice(start, end).replace(/\s+/g, " ");
      found.push({ rule, phrase, start, end, message: `\u201c${phrase}\u201d ${says}` });
    }
  }
  // One reminder for one stretch of words: the first rule to cover it, and the longer match where two begin together.
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  return found.filter((reminder, at) => !found.slice(0, at).some((earlier) => reminder.start < earlier.end));
}
