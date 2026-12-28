import { describe, expect, it } from "vitest";
import { fairHousingReminders } from "@/lib/fair-housing";

/*
 * A sentence both ways for every rule and every exception. "Reminds" must bring
 * a reminder from that rule; "silent" must bring none from any rule.
 *
 * These are the rules' own account of themselves. They were drawn from the
 * statute's words, from wording quoted from real advertisements in published
 * research, and from false alarms and misses found when the rules were run on
 * real rental advertisements. A sentence here is a decision: change it only
 * with the rule it belongs to.
 */
const RULES: { rule: number; about: string; reminds: string[]; silent: string[] }[] = [
  {
    rule: 1,
    about: "children excluded",
    reminds: [
      "No kids.",
      "Adults only building.",
      "Sorry, no children.",
      "No drugs, felons, or children.",
      "55+ acres of pasture. No kids.",
      "We do not allow children due to the age of the apartments.",
      "No pets or children.",
      "A luxurious adult community.",
      "No children.",
      "Over 55 acres of pasture. No children.",
      "Independent living. No children.",
      "Beautiful property on over 55 acres. No children allowed.",
      "Not suitable for children.",
      "No families with children.",
      "60 apartments in this building. No children.",
      "62 apartments in this building. No children.",
      "55 units, 62 parking spaces. No kids.",
    ],
    silent: [
      "No children's pool in this complex.",
      "Kids' playroom upstairs.",
      "Children welcome.",
      "55+ community, no residents under 18 per HOA.",
      "Adult-height vanities.",
      "No pets, children welcome.",
      "$25 application fee per adult living in unit.",
      "This 55 adult community has a clubhouse. No children.",
      "Housing for older persons, no pets, no children.",
      "Maximum two people.",
      "Over 55 community. No children.",
      "Independent living community for seniors. No children.",
      "No kids' playroom upstairs.",
      "Family room. Senior center nearby.",
      "62+ apartments for seniors. No children.",
      "This 55 adult community has a pool. No children.",
    ],
  },
  {
    rule: 2,
    about: "who the home suits",
    reminds: [
      "Perfect for students or young professionals.",
      "Seeking a mature and quiet individual.",
      "Perfect for newlyweds or retired couples.",
      "Ideal for a professional couple.",
      "Perfect for empty nesters.",
      "Great for retirees.",
      "Perfect for a growing family.",
      "Ideal for empty nesters.",
      "Perfect for young professionals and retirees.",
      "Perfect for families.",
      "This home is perfect for families.",
      "This home is perfect for empty nesters.",
      "Perfect space for a single person or even a couple.",
      "Good-size unit for a single person or couple.",
      "The perfect home for your family.",
    ],
    silent: [
      "Great for students, two blocks from campus.",
      "Mature landscaping.",
      "Perfect for entertaining.",
      "Professionals will love the commute.",
      "Perfect for investors.",
      "Great for commuters.",
      "Perfect for entertaining family and friends.",
      "Great for family dinners.",
      "Ideal for everyone, from singles to families.",
      "Perfect for families and young professionals alike.",
      "The picnic area is perfect for families.",
      "The backyard is perfect for family gatherings.",
      "Great location for commuters.",
      "The pool deck offers a great space for family enjoyment or relaxation.",
    ],
  },
  {
    rule: 3,
    about: "religion",
    reminds: [
      "Christian renters only.",
      "Jews not allowed.",
      "Only Muslims apply.",
      "Christian family preferred.",
      "Christian home.",
      "No Muslims.",
    ],
    silent: [
      "Walking distance to St. Mary's Catholic Church.",
      "Near Christian Brothers School.",
      "Two blocks from the Jewish Community Center.",
      "Mission style.",
    ],
  },
  {
    rule: 4,
    about: "race, color and national origin",
    reminds: [
      "Hispanic applicants preferred.",
      "No foreigners.",
      "Hispanic residence.",
      "White tenants preferred.",
      "Asian family wanted.",
    ],
    silent: [
      "Near 4Gs Mexican family restaurant.",
      "Beautiful white home with black shutters.",
      "Indian Hills Drive.",
      "Spanish Colonial with Mexican tile.",
      "Minutes to Chinatown.",
      "U.S. citizens preferred.",
    ],
  },
  {
    rule: 5,
    about: "who lives nearby",
    reminds: [
      "Area is mainly Mexican.",
      "Historically Irish neighborhood.",
      "The neighbors are all Christian.",
      "A nice Jewish community.",
    ],
    silent: [
      "Voted an All American community in 2008.",
      "Established neighborhood.",
      "Located in Little Italy.",
      "Historic district.",
      "Quiet street.",
    ],
  },
  {
    rule: 6,
    about: "language",
    reminds: [
      "Must speak English.",
      "Spanish speaking tenants only.",
      "English speakers preferred.",
    ],
    silent: [
      "Listing agent speaks Spanish.",
      "English garden.",
      "Spanish tile.",
    ],
  },
  {
    rule: 7,
    about: "sex",
    reminds: [
      "Female tenants only.",
      "No men.",
      "Gentlemen preferred.",
    ],
    silent: [
      "Room for rent in my home, female roommate only, shared bath.",
      "Ladies' locker room at the club.",
      "His and hers closets.",
    ],
  },
  {
    rule: 8,
    about: "disability",
    reminds: [
      "Not suitable for wheelchair users.",
      "Must be able-bodied.",
      "No handicapped.",
    ],
    silent: [
      "Second-floor walk-up, no elevator.",
      "Wheelchair ramp and roll-in shower.",
      "Not wheelchair accessible.",
    ],
  },
  {
    rule: 9,
    about: "assistance animals refused",
    reminds: [
      "No pets, no service animals.",
      "Emotional support animals not accepted.",
    ],
    silent: [
      "No pets.",
      "Service animals welcome.",
      "Pet deposit required.",
    ],
  },
  {
    rule: 10,
    about: "housing vouchers refused",
    reminds: [
      "No HUD.",
      "Cannot be approved for HUD.",
      "Section 8 not available.",
      "Sorry, don't accept DSS or Section 8.",
      "We do not accept city rental vouchers.",
      "Sorry this place isn't accepting subsidies.",
      "We no longer accept HUD VASH.",
      "No Section 8.",
      "NO SEC 8",
      "We do not accept housing vouchers.",
    ],
    silent: [
      "Section 8 welcome, no pets.",
      "HUD approved.",
      "Section 8 accepted.",
      "Vouchers welcome.",
    ],
  },
  {
    rule: 11,
    about: "age or marital status as a limit",
    reminds: [
      "55+ community. Married couples only.",
      "62+ community. No unmarried couples.",
      "Married couples only.",
      "No unmarried couples.",
      "Retired couple preferred.",
    ],
    silent: [
      "55+ community. Seniors only.",
      "Single-family home.",
      "Senior tax exemption may apply.",
      "62+ community.",
      "Older home with character.",
    ],
  },
];

describe("fair-housing reminders", () => {
  for (const { rule, about, reminds, silent } of RULES) {
    describe(`rule ${rule}: ${about}`, () => {
      it.each(reminds)("reminds: %s", (remarks) => {
        expect(fairHousingReminders(remarks).map((r) => r.rule)).toContain(rule);
      });
      it.each(silent)("silent: %s", (remarks) => {
        expect(fairHousingReminders(remarks)).toEqual([]);
      });
    });
  }

  it("quotes the writer's own words, as typed", () => {
    const [reminder] = fairHousingReminders("Updated kitchen. Perfect for Empty Nesters! Close to shops.");
    expect(reminder.phrase).toBe("Perfect for Empty Nesters");
    expect(reminder.message).toBe(
      "\u201cPerfect for Empty Nesters\u201d may suggest that families with children are less welcome. Consider describing what makes the home appealing, such as single-level living or a low-maintenance yard.",
    );
  });

  it("says of a refused voucher that the rule depends on where the home is", () => {
    expect(fairHousingReminders("NO SEC 8")[0].message).toBe(
      "\u201cNO SEC 8\u201d indicates that housing vouchers are not accepted. Refusing vouchers may be prohibited in your area or under applicable housing program rules. Please review this wording.",
    );
  });

  it("says where in the remarks each one is, in the order written", () => {
    const remarks = "No Section 8. Great yard.\nNo kids.";
    const found = fairHousingReminders(remarks);
    expect(found.map((r) => [r.rule, remarks.slice(r.start, r.end)])).toEqual([
      [10, "No Section 8"],
      [1, "No kids"],
    ]);
  });

  it("gives one reminder for one stretch of words", () => {
    expect(fairHousingReminders("Perfect for young professionals and retirees.")).toHaveLength(1);
  });

  it("reads typographic apostrophes and any spacing or capitals", () => {
    expect(fairHousingReminders("No children\u2019s pool.")).toEqual([]);
    expect(fairHousingReminders("NO   KIDS")).toHaveLength(1);
    expect(fairHousingReminders("no sec. 8")).toHaveLength(1);
  });

  it("has nothing to say about empty remarks", () => {
    expect(fairHousingReminders("")).toEqual([]);
  });
});
