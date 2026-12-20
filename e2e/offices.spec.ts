/*
 * Office administration through the running application: MLS staff add an
 * office and move an agent into it while that agent is signed in. On the
 * agent's next request their own listing is still theirs and still names its
 * old office, and what they may see of colleagues' listings has changed.
 */
import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { openAdmin } from "./admin-menu";
import { Client } from "pg";

const password = process.env.DEMO_PASSWORD!;
const run = Date.now();
const STAFF = "morgan.ellis@osmls.example";
const MOVER = `mover-${run}@osmls.example`;
const OLD_OFFICE = `Old Office ${run}`;
const NEW_OFFICE = `New Office ${run}`;
const OLD_DOC = `old-office-document-${run}`;
const NEW_DOC = `new-office-document-${run}`;

let db: Client;
test.beforeAll(async () => {
  db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
});
test.afterAll(() => db.end());

/** An agent with a sign-in. Its password is the demo one, copied as stored from a seeded account. */
async function insertAgent(email: string, id: string, officeKey: string) {
  const userId = randomUUID();
  await db.query(`insert into "user" (id, name, email) values ($1, $2, $3)`, [userId, `Agent ${id}`, email]);
  await db.query(
    `insert into "account" (id, "accountId", "providerId", "userId", password)
     select $1, $2, 'credential', $2, a.password from "account" a join "user" u on u.id = a."userId" where u.email = 'alex.rivera@osmls.example'`,
    [randomUUID(), userId],
  );
  const { rows } = await db.query(
    `insert into "Member" ("MemberMlsId", "MemberFirstName", "MemberLastName", "MemberFullName", "MemberEmail", "OfficeKey", "OsmlsRole", "OsmlsUserId")
     values ($1, 'Agent', $1, $2, $3, $4, 'agent', $5) returning "MemberKey"`,
    [id, `Agent ${id}`, email, officeKey, userId],
  );
  return rows[0].MemberKey as string;
}

/** A Pending listing, so that how it is shown is not open to every member. */
async function insertListing(number: string, agentKey: string, officeKey: string) {
  const { rows } = await db.query(
    `insert into "Property" ("StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ListingContractDate",
       "StreetNumber", "StreetName", "City", "StateOrProvince", "PostalCode", "UnparsedAddress", "BedroomsTotal",
       "BathroomsTotalInteger", "ListAgentKey", "ListOfficeKey")
     values ('Active', 'Residential', 500000, 500000, '2026-01-05', $1, 'Office Rd', $2, 'WA', '96565', $3, 3, 2, $4, $5)
     returning "ListingKey"`,
    [number, `Officeville${run}`, `${number} Office Rd, Officeville${run}, WA 96565`, agentKey, officeKey],
  );
  return rows[0].ListingKey as string;
}

async function insertOfficeDocument(listingKey: string, name: string) {
  const { rows } = await db.query(
    `insert into "Media" ("ResourceRecordKey", "MediaCategory", "MediaType", "Order", "ShortDescription", "Permission",
       "OsmlsStoragePath", "OsmlsFileSize", "OsmlsFileHash")
     values ($1, 'Document', 'application/pdf', 1, $2, 'Office Only', $3, 10, 'x') returning "MediaKey"`,
    [listingKey, name, `missing-${name}.pdf`],
  );
  return rows[0].MediaKey as string;
}

async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/search/);
}

/** What a signed-in session is sent for a listing, as text. */
const sent = async (context: BrowserContext, listingKey: string) => (await context.request.get(`/listings/${listingKey}`)).text();

test("staff add an office and move a signed-in agent into it; the agent's access changes on their next request", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { rows: [oldOffice] } = await db.query(
    `insert into "Office" ("OfficeMlsId", "OfficeName") values ($1, $2) returning "OfficeKey"`,
    [`OLD${run}`, OLD_OFFICE],
  );
  const mover = await insertAgent(MOVER, `MV${run}`, oldOffice.OfficeKey);
  const formerColleague = await insertAgent(`colleague-${run}@osmls.example`, `FC${run}`, oldOffice.OfficeKey);
  const ownListing = await insertListing("1", mover, oldOffice.OfficeKey);
  const oldListing = await insertListing("2", formerColleague, oldOffice.OfficeKey);
  const oldDoc = await insertOfficeDocument(oldListing, OLD_DOC);

  // ---- The agent signs in while still in the old office ----
  const theirs = await browser.newContext();
  const agent = await theirs.newPage();
  await signIn(agent, MOVER);
  expect(await sent(theirs, oldListing)).toContain(OLD_DOC);

  // ---- 1. Staff create an office ----
  await signIn(page, STAFF);
  await openAdmin(page, "Offices");
  const add = page.getByTestId("add-office");
  await add.getByLabel("Office name").fill(NEW_OFFICE);
  await add.getByLabel("Office ID").fill(`NEW${run}`);
  await add.getByLabel("City (optional)").fill("Port Alder");
  await add.getByRole("button", { name: "Add office" }).click();
  await expect(add.getByRole("status")).toHaveText(`${NEW_OFFICE} was added.`);
  const officeRow = page.getByTestId("offices").getByRole("row").filter({ hasText: `NEW${run}` });
  await expect(officeRow).toContainText("Active");
  await expect(officeRow.getByRole("cell").nth(3)).toHaveText("0");

  // Someone already works there, with an office-only document on their listing.
  const { rows: [newOffice] } = await db.query(`select "OfficeKey" from "Office" where "OfficeMlsId" = $1`, [`NEW${run}`]);
  const newColleague = await insertAgent(`new-colleague-${run}@osmls.example`, `NC${run}`, newOffice.OfficeKey);
  const newListing = await insertListing("3", newColleague, newOffice.OfficeKey);
  const newDoc = await insertOfficeDocument(newListing, NEW_DOC);
  // Before the move, that document is not the agent's to see.
  expect(await sent(theirs, newListing)).not.toContain(NEW_DOC);

  // ---- 2. Staff move the agent, who still has their session open ----
  await page.goto(`/admin/members/${mover}`);
  const officeSection = page.getByTestId("member-office");
  await expect(officeSection.getByTestId("member-office-name")).toHaveText(OLD_OFFICE);
  await officeSection.getByLabel("Move to").selectOption({ label: NEW_OFFICE });
  await officeSection.getByRole("button", { name: "Move agent" }).click();
  // A reason is required.
  await expect(officeSection.getByTestId("member-office-name")).toHaveText(OLD_OFFICE);
  await officeSection.getByLabel("Reason for the move").fill(`Joined the new office ${run}`);
  await officeSection.getByRole("button", { name: "Move agent" }).click();
  await expect(officeSection.getByTestId("member-office-name")).toHaveText(NEW_OFFICE);

  // ---- 3. The agent's own listing: still theirs by name and still under the old office, but no longer theirs to change ----
  await agent.goto(`/listings/${ownListing}`);
  await expect(agent).toHaveURL(new RegExp(ownListing));
  await expect(agent.getByText(OLD_OFFICE)).toBeVisible();
  await expect(agent.getByTestId("left-brokerage")).toHaveText("You are no longer with the brokerage that holds this listing. Its responsible broker, a manager there, or MLS staff can change it.");
  await expect(agent.getByRole("link", { name: "Edit listing" })).toHaveCount(0);
  // Asked for directly, the edit page sends them back.
  await agent.goto(`/listings/${ownListing}/edit`);
  await expect(agent).toHaveURL(new RegExp(`/listings/${ownListing}$`));
  const { rows: [own] } = await db.query(`select "ListOfficeKey", "ListAgentKey" from "Property" where "ListingKey" = $1`, [ownListing]);
  expect(own).toEqual({ ListOfficeKey: oldOffice.OfficeKey, ListAgentKey: mover });

  // ---- 4. Colleagues' listings: the old office's document is gone, the new office's has come ----
  const old = await sent(theirs, oldListing);
  expect(old.includes(OLD_DOC)).toBe(false);
  expect(old.includes(oldDoc)).toBe(false);
  const fresh = await sent(theirs, newListing);
  expect(fresh).toContain(NEW_DOC);
  expect(fresh).toContain(newDoc);
  // Asked for directly, the old office's document is refused like one that does not exist.
  expect((await theirs.request.get(`/documents/${oldDoc}`, { maxRedirects: 0 })).status()).toBe(404);

  // The move is on record with who made it and why.
  const { rows: history } = await db.query(
    `select h."ChangeType", h."PreviousValue", h."NewValue", h."OsmlsCorrectionReason", m."MemberEmail" as by
     from "HistoryTransactional" h join "Member" m on m."MemberKey" = h."ChangedByMemberKey"
     where h."ResourceName" = 'Member' and h."ResourceRecordKey" = $1`,
    [mover],
  );
  expect(history).toEqual([
    { ChangeType: "Office Move", PreviousValue: oldOffice.OfficeKey, NewValue: newOffice.OfficeKey, OsmlsCorrectionReason: `Joined the new office ${run}`, by: STAFF },
  ]);
  await theirs.close();
});

test("office pages are for MLS staff only; an office with an active agent cannot be deactivated, and a suspended agent cannot return to an inactive office", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const name = `Closing Office ${run}`;
  const { rows: [target] } = await db.query(`insert into "Office" ("OfficeMlsId", "OfficeName") values ($1, $2) returning "OfficeKey"`, [`CLO${run}`, name]);
  const agentKey = await insertAgent(`closing-${run}@osmls.example`, `CL${run}`, target.OfficeKey);
  const officePage = `/admin/offices/${target.OfficeKey}`;

  // ---- No one but active MLS staff has these pages ----
  for (const [email, expected] of [["alex.rivera@osmls.example", 404], ["riley.chen@osmls.example", "sign-in"], [null, "sign-in"]] as const) {
    const context = await browser.newContext();
    if (email) {
      const visitor = await context.newPage();
      await visitor.goto("/sign-in");
      await visitor.getByLabel("Email").fill(email);
      await visitor.getByLabel("Password").fill(password);
      await visitor.getByRole("button", { name: "Sign in" }).click();
      if (expected === 404) await expect(visitor).toHaveURL(/\/search/);
      else await expect(visitor.getByRole("button", { name: "Sign in" })).toBeEnabled();
      await visitor.close();
    }
    for (const path of ["/admin/offices", officePage, "/admin/offices/00000000-0000-4000-8000-000000000000"]) {
      const response = await context.request.get(path);
      if (expected === 404) expect(response.status(), `${email} ${path}`).toBe(404);
      else expect(response.url(), `${email} ${path}`).toContain("/sign-in");
      expect((await response.text()).includes(name), `${email} ${path}`).toBe(false);
    }
    await context.close();
  }

  // ---- Deactivating is refused while the office has an active agent ----
  await signIn(page, STAFF);
  await page.goto(`/admin/offices?q=CLO${run}`);
  await expect(page.getByTestId("office-count")).toHaveText("1 office");
  await page.getByTestId("offices").getByRole("link", { name }).click();
  await expect(page.getByTestId("office-summary")).toContainText("Main office");
  const status = page.getByTestId("office-status-section");
  await status.getByLabel("Reason").fill("Closing for the test");
  await status.getByRole("button", { name: "Deactivate office" }).click();
  await expect(status.getByRole("alert")).toContainText(`This office has 1 active member (Agent CL${run}). Move or suspend them first.`);
  await expect(status.getByTestId("office-status")).toHaveText("Active");

  // ---- With the agent suspended, it goes through ----
  await page.getByTestId("office-members").getByRole("link", { name: `Agent CL${run}` }).click();
  const access = page.getByTestId("member-access");
  await access.getByLabel("Reason").fill("Suspended for the test");
  await access.getByRole("button", { name: "Suspend access" }).click();
  await expect(access.getByTestId("member-status")).toHaveText("Suspended");
  await page.goto(officePage);
  await status.getByLabel("Reason").fill("Closing for the test");
  await status.getByRole("button", { name: "Deactivate office" }).click();
  await expect(status.getByTestId("office-status")).toHaveText("Inactive");

  // ---- The suspended agent cannot be reinstated into the inactive office ----
  await page.goto(`/admin/members/${agentKey}`);
  await access.getByLabel("Reason").fill("Back for the test");
  await access.getByRole("button", { name: "Reinstate access" }).click();
  await expect(access.getByRole("alert")).toContainText(`${name} is inactive, so they cannot be reinstated there.`);
  await expect(access.getByTestId("member-status")).toHaveText("Suspended");
  // The inactive office is not offered as somewhere to add a member.
  await page.goto("/admin/members");
  await expect(page.getByTestId("add-member").getByLabel("Office (agents and brokerage staff)").getByRole("option", { name })).toHaveCount(0);

  // ---- Reactivated, the office takes them back, and the record shows it all ----
  await page.goto(officePage);
  await status.getByLabel("Reason").fill("Reopened for the test");
  await status.getByRole("button", { name: "Reactivate office" }).click();
  await expect(status.getByTestId("office-status")).toHaveText("Active");
  await page.goto(`/admin/members/${agentKey}`);
  await access.getByLabel("Reason").fill("Back for the test");
  await access.getByRole("button", { name: "Reinstate access" }).click();
  await expect(access.getByTestId("member-status")).toHaveText("Active");
  await page.goto(officePage);
  const record = page.getByTestId("office-history");
  await expect(record).toContainText("Reopened for the test");
  await expect(record).toContainText("Closing for the test");
  await expect(record.getByRole("row").nth(1)).toContainText("Morgan Ellis");
});

test("changing the brokerage of an office with open listings says how many, and needs confirming and a reason", async ({ page }) => {
  const { rows: [held] } = await db.query(`insert into "Office" ("OfficeMlsId", "OfficeName") values ($1, $2) returning "OfficeKey"`, [`HB${run}`, `Holding Office ${run}`]);
  const { rows: [other] } = await db.query(`insert into "Office" ("OfficeMlsId", "OfficeName") values ($1, $2) returning "OfficeKey"`, [`OB${run}`, `Other Brokerage ${run}`]);
  const agent = await insertAgent(`holder-${run}@osmls.example`, `HA${run}`, held.OfficeKey);
  await insertListing("7", agent, held.OfficeKey);
  await insertListing("8", agent, held.OfficeKey);

  await signIn(page, STAFF);
  await page.goto(`/admin/offices/${held.OfficeKey}`);
  const brokerage = page.getByTestId("office-brokerage");
  await expect(brokerage.getByTestId("brokerage-warning")).toContainText(`Holding Office ${run} services 2 open listings. Changing the office's brokerage does not move them`);
  await brokerage.getByLabel("Branch of").selectOption({ label: `Other Brokerage ${run}` });
  await brokerage.getByLabel("Reason").fill("Entered under the wrong brokerage");
  await brokerage.getByRole("button", { name: "Save brokerage" }).click();
  // Refused without the confirmation, and what was typed is kept.
  await expect(brokerage.getByRole("alert").first()).toContainText("Tick the box to confirm that you are authorized to make this change.");
  await expect(brokerage.getByLabel("Reason")).toHaveValue("Entered under the wrong brokerage");
  expect((await db.query(`select "MainOfficeKey" from "Office" where "OfficeKey" = $1`, [held.OfficeKey])).rows[0].MainOfficeKey).toBeNull();

  await brokerage.getByLabel("I am authorized to change this office’s brokerage.").check();
  await brokerage.getByRole("button", { name: "Save brokerage" }).click();
  await expect(brokerage.getByRole("status")).toContainText("Brokerage saved.");
  expect((await db.query(`select "MainOfficeKey" from "Office" where "OfficeKey" = $1`, [held.OfficeKey])).rows[0].MainOfficeKey).toBe(other.OfficeKey);
  await expect(page.getByTestId("office-history")).toContainText("Entered under the wrong brokerage (2 open listings at the time, left with the brokerage that held them)");
  // The listings did not go with the office: they are still held by the brokerage that had them, and the page says so.
  await expect(page.getByTestId("office-brokerage-name")).toHaveText(`Other Brokerage ${run}`);
  await expect(page.getByTestId("held-elsewhere")).toContainText("2 open listings serviced from this office are held by another brokerage");
  const { rows } = await db.query(`select count(distinct p."OsmlsBrokerageKey")::int as n, bool_and(p."OsmlsBrokerageKey" <> o."OsmlsBrokerageKey") as apart
    from "Property" p join "Office" o on o."OfficeKey" = p."ListOfficeKey" where p."ListOfficeKey" = $1`, [held.OfficeKey]);
  expect(rows[0]).toEqual({ n: 1, apart: true });
});

test("staff put a responsible broker into an office, replace them, and end a position; the screen says who answers for the office", async ({ page }) => {
  const { rows: [firm] } = await db.query(`insert into "Office" ("OfficeMlsId", "OfficeName") values ($1, $2) returning "OfficeKey"`, [`PF${run}`, `Position Firm ${run}`]);
  const pat = await insertAgent(`pat-${run}@osmls.example`, `PT${run}`, firm.OfficeKey);
  const morgan = await insertAgent(`morgan-b-${run}@osmls.example`, `MB${run}`, firm.OfficeKey);

  await signIn(page, STAFF);
  await page.goto(`/admin/offices/${firm.OfficeKey}`);
  const positions = page.getByTestId("office-positions");
  await expect(page.getByTestId("office-answers-for")).toHaveText("Nobody has been put in as responsible broker for this office or for its brokerage.");

  const give = async (member: string, held: string, reach: string, reason: string) => {
    const form = positions.locator("form").last();
    await form.locator('select[name="memberKey"]').selectOption(member);
    await form.locator('select[name="position"]').selectOption(held);
    await form.locator('select[name="reach"]').selectOption(reach);
    await form.getByLabel("Reason").fill(reason);
    await form.getByRole("button", { name: "Give position" }).click();
  };
  // Refused without a reason at the field, by the browser, before anything is sent.
  await positions.locator("form").last().getByRole("button", { name: "Give position" }).click();
  await expect(page.getByTestId("office-positions-held")).toHaveCount(0);

  await give(pat, "Responsible Broker", "brokerage", "First appointed");
  await expect(positions.getByRole("status").last()).toContainText("Position given.");
  await expect(page.getByTestId("office-answers-for")).toHaveText(`Agent PT${run} answers for this office, as responsible broker for the whole of Position Firm ${run}.`);
  await expect(page.getByTestId("office-positions-held")).toContainText(`Responsible Broker, the whole of Position Firm ${run}`);

  // Replaced: one at a time, and nothing else about either of them changes.
  await give(morgan, "Responsible Broker", "brokerage", "Pat retired");
  await expect(page.getByTestId("office-answers-for")).toContainText(`Agent MB${run} answers for this office`);
  await expect(page.getByTestId("office-positions-held").getByRole("listitem")).toHaveCount(1);
  const { rows: ended } = await db.query(
    `select h."ChangeType", h."OsmlsCorrectionReason" from "HistoryTransactional" h where h."ResourceName" = 'Member' and h."ResourceRecordKey" = $1 and h."FieldName" = 'OsmlsPosition' order by h."OsmlsSequence"`,
    [pat],
  );
  expect(ended).toEqual([
    { ChangeType: "Position Given", OsmlsCorrectionReason: "First appointed" },
    { ChangeType: "Position Ended", OsmlsCorrectionReason: `Replaced by Agent MB${run}. Pat retired` },
  ]);
  expect((await db.query(`select "OsmlsRole", "MemberStatus" from "Member" where "MemberKey" = $1`, [pat])).rows[0]).toEqual({ OsmlsRole: "agent", MemberStatus: "Active" });

  // A manager for this office alone, then ended with a reason.
  await give(pat, "Manager", "office", "Stays on as manager");
  const managers = page.getByTestId("office-positions-held").getByRole("listitem").filter({ hasText: "Manager, this office" });
  await expect(managers).toContainText(`Agent PT${run}`);
  await managers.getByLabel("Reason for ending it").fill("Stepped down");
  await managers.getByRole("button", { name: "End position" }).click();
  await expect(page.getByTestId("office-positions-held").getByRole("listitem")).toHaveCount(1);

  // The whole brokerage's responsible broker, while it has agents, is replaced and not removed.
  const broker = page.getByTestId("office-positions-held").getByRole("listitem").first();
  await broker.getByLabel("Reason for ending it").fill("Leaving");
  await broker.getByRole("button", { name: "End position" }).click();
  await expect(broker.getByRole("alert")).toContainText("Put their replacement into the position instead: that ends this one.");
  await expect(page.getByTestId("office-answers-for")).toContainText(`Agent MB${run} answers for this office`);
});

test("a manager and an administrator work on their office's listing by their positions; the administrator is not shown when its agreement ends; nobody else can", async ({ browser }) => {
  const office = async (id: string, name: string) => (await db.query(`insert into "Office" ("OfficeMlsId", "OfficeName") values ($1, $2) returning "OfficeKey", "OsmlsBrokerageKey"`, [id, name])).rows[0];
  const firm = await office(`AU${run}`, `Authority Firm ${run}`);
  const elsewhere = await office(`AX${run}`, `Authority Elsewhere ${run}`);
  const agent = await insertAgent(`au-agent-${run}@osmls.example`, `AUA${run}`, firm.OfficeKey);
  const people = { manager: `au-manager-${run}@osmls.example`, administrator: `au-admin-${run}@osmls.example`, colleague: `au-colleague-${run}@osmls.example`, outsider: `au-outsider-${run}@osmls.example` };
  const manager = await insertAgent(people.manager, `AUM${run}`, firm.OfficeKey);
  const administrator = await insertAgent(people.administrator, `AUD${run}`, firm.OfficeKey);
  await insertAgent(people.colleague, `AUC${run}`, firm.OfficeKey);
  const outsider = await insertAgent(people.outsider, `AUO${run}`, elsewhere.OfficeKey);
  const hold = (who: string, position: string, at: { OfficeKey: string; OsmlsBrokerageKey: string }) =>
    db.query(`insert into "OsmlsPosition" ("MemberKey", "Position", "BrokerageKey", "OfficeKey") values ($1, $2, $3, $4)`, [who, position, at.OsmlsBrokerageKey, at.OfficeKey]);
  await hold(manager, "Manager", firm);
  await hold(administrator, "Administrator", firm);
  // A responsible broker somewhere else has nothing over this listing.
  await hold(outsider, "Responsible Broker", elsewhere);
  const listing = await insertListing("77", agent, firm.OfficeKey);
  await db.query(`insert into "OsmlsListingAgreement" ("ListingKey", "ExpirationDate") values ($1, '2999-12-31')`, [listing]);

  const as = async (email: string) => {
    const page = await (await browser.newContext()).newPage();
    await signIn(page, email);
    await page.goto(`/listings/${listing}`);
    return page;
  };
  const expires = "Listing agreement expires";

  // The manager: told in what position they act, shown the date, and able to change the listing.
  const m = await as(people.manager);
  await expect(m.getByTestId("acting-capacity")).toHaveText("You can work on this listing as Manager. What you change is recorded as yours, in that position.");
  await expect(m.getByText(expires)).toBeVisible();
  await m.getByRole("link", { name: "Edit listing" }).click();
  await expect(m.getByLabel(expires)).toHaveValue("2999-12-31");
  await m.getByLabel("List price").fill("510000");
  await m.getByRole("button", { name: "Save changes" }).click();
  await expect(m.getByTestId("list-price")).toHaveText("$510,000");

  // The administrator: able to change it, and neither shown nor asked the date, which stays as it was.
  const a = await as(people.administrator);
  await expect(a.getByTestId("acting-capacity")).toContainText("as Administrator");
  await expect(a.getByText(expires)).toHaveCount(0);
  await a.getByRole("link", { name: "Edit listing" }).click();
  await expect(a.getByLabel("List price")).toHaveValue("510000");
  await expect(a.getByLabel(expires)).toHaveCount(0);
  expect(await a.content()).not.toContain("2999-12-31");
  await a.getByLabel("List price").fill("520000");
  await a.getByRole("button", { name: "Save changes" }).click();
  await expect(a.getByTestId("list-price")).toHaveText("$520,000");
  expect((await db.query(`select "ExpirationDate"::text as d from "OsmlsListingAgreement" where "ListingKey" = $1`, [listing])).rows[0].d).toBe("2999-12-31");

  // A colleague with no position, and another brokerage's responsible broker: no way in, by the page or by its address.
  for (const email of [people.colleague, people.outsider]) {
    const page = await as(email);
    await expect(page.getByTestId("acting-capacity")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Edit listing" })).toHaveCount(0);
    await expect(page.getByText(expires)).toHaveCount(0);
    await page.goto(`/listings/${listing}/edit`);
    await expect(page).toHaveURL(new RegExp(`/listings/${listing}$`));
    await page.context().close();
  }

  // The position ends while the manager has the form open: what they then send is refused, and saves nothing.
  await m.getByRole("link", { name: "Edit listing" }).click();
  await m.getByLabel("List price").fill("1");
  await db.query(`update "OsmlsPosition" set "EndTimestamp" = now() where "MemberKey" = $1`, [manager]);
  await m.getByRole("button", { name: "Save changes" }).click();
  await expect(m.getByRole("alert").first()).toContainText("Only the listing agent, someone with a position over it at its brokerage, or MLS staff can change this listing.");
  expect((await db.query(`select "ListPrice"::int as p from "Property" where "ListingKey" = $1`, [listing])).rows[0].p).toBe(520000);

  // What each did is in the listing's history as theirs, in the position they did it by.
  const staff = await as(STAFF);
  const rows = staff.getByTestId("history-table").getByRole("row").filter({ hasText: "List Price" });
  await expect(rows.filter({ hasText: `AUM${run}` }).getByTestId("history-capacity")).toHaveText("As Manager");
  await expect(rows.filter({ hasText: `AUD${run}` }).getByTestId("history-capacity")).toHaveText("As Administrator");
  for (const page of [m, a, staff]) await page.context().close();
});

test("a broker gives a departed agent's listings to another of her agents; staff transfer one to another brokerage on recorded authorization", async ({ browser }) => {
  const office = async (id: string, name: string) => (await db.query(`insert into "Office" ("OfficeMlsId", "OfficeName") values ($1, $2) returning "OfficeKey", "OsmlsBrokerageKey"`, [id, name])).rows[0];
  const firm = await office(`CH${run}`, `Hands Firm ${run}`);
  const other = await office(`CX${run}`, `Hands Other ${run}`);
  const emails = { broker: `ch-broker-${run}@osmls.example`, leaver: `ch-leaver-${run}@osmls.example`, taker: `ch-taker-${run}@osmls.example`, colleague: `ch-colleague-${run}@osmls.example` };
  const broker = await insertAgent(emails.broker, `CHB${run}`, firm.OfficeKey);
  const leaver = await insertAgent(emails.leaver, `CHL${run}`, firm.OfficeKey);
  await insertAgent(emails.taker, `CHT${run}`, firm.OfficeKey);
  await insertAgent(emails.colleague, `CHC${run}`, firm.OfficeKey);
  await db.query(`insert into "OsmlsPosition" ("MemberKey", "Position", "BrokerageKey") values ($1, 'Responsible Broker', $2)`, [broker, firm.OsmlsBrokerageKey]);
  const [stays, alsoStays, goes] = [await insertListing("81", leaver, firm.OfficeKey), await insertListing("82", leaver, firm.OfficeKey), await insertListing("83", leaver, firm.OfficeKey)];
  for (const l of [stays, alsoStays, goes]) await db.query(`insert into "OsmlsListingAgreement" ("ListingKey", "ExpirationDate") values ($1, '2999-12-31')`, [l]);
  const agentOf = async (key: string) => (await db.query(`select m."MemberMlsId" as id, p."OsmlsBrokerageKey" as b from "Property" p join "Member" m on m."MemberKey" = p."ListAgentKey" where p."ListingKey" = $1`, [key])).rows[0];
  const page = async (email: string) => {
    const p = await (await browser.newContext()).newPage();
    await signIn(p, email);
    return p;
  };

  // While the agent is with the firm, the broker's page has nothing, and a colleague has no such page.
  const b = await page(emails.broker);
  await b.goto("/search?mine=1&s=1");
  await b.getByRole("link", { name: "Listings needing an agent" }).click();
  await expect(b.getByTestId("none-in-need")).toBeVisible();
  const c = await page(emails.colleague);
  await c.goto("/search?mine=1&s=1");
  await expect(c.getByRole("link", { name: "Assistants" })).toBeVisible();
  await expect(c.getByRole("link", { name: "Listings needing an agent" })).toHaveCount(0);
  expect((await c.request.get("/brokerage")).status()).toBe(404);
  await c.goto(`/listings/${stays}`);
  await expect(c.getByTestId("changing-hands")).toHaveCount(0);

  // The agent goes to another brokerage. Nothing moves; the broker is shown all three.
  await db.query(`update "Member" set "OfficeKey" = $1 where "MemberKey" = $2`, [other.OfficeKey, leaver]);
  await b.reload();
  const inNeed = b.getByTestId("agent-in-need");
  await expect(inNeed).toContainText(`Agent CHL${run} has left the brokerage: 3 listings`);

  // One goes with the agent: staff transfer it from the listing, saying why and on whose word.
  const staff = await page(STAFF);
  await staff.goto(`/listings/${goes}`);
  await staff.getByTestId("transfer-form").getByLabel("Member ID of the agent it goes to").fill(`CHL${run}`);
  await staff.getByTestId("transfer-form").getByRole("button", { name: "Review transfer" }).click();
  // Staff are shown which brokerage it would go to, by name and by its own key, and what goes with it, before anything moves.
  const review = staff.getByTestId("transfer-review");
  await expect(staff.getByTestId("transfer-from")).toHaveText(`Hands Firm ${run} (brokerage ${firm.OsmlsBrokerageKey})`);
  await expect(staff.getByTestId("transfer-to")).toHaveText(`Hands Other ${run} (brokerage ${other.OsmlsBrokerageKey})`);
  await expect(review).toContainText("the date its agreement ends");
  expect((await agentOf(goes)).b).toBe(firm.OsmlsBrokerageKey);

  // Meanwhile the agent goes to a third brokerage. What staff reviewed was the other: nothing is transferred, and they are told.
  const third = await office(`CY${run}`, `Hands Third ${run}`);
  await db.query(`update "Member" set "OfficeKey" = $1 where "MemberKey" = $2`, [third.OfficeKey, leaver]);
  await review.getByLabel("Reason").fill("The seller goes with the agent");
  await review.getByLabel("Who authorized it").fill("Seller's release; both brokers by email");
  await review.getByRole("button", { name: /^Transfer to/ }).click();
  await expect(staff.getByText("not the brokerage you were shown. Nothing was transferred.").first()).toBeVisible();
  expect((await agentOf(goes)).b).toBe(firm.OsmlsBrokerageKey);
  await db.query(`update "Member" set "OfficeKey" = $1 where "MemberKey" = $2`, [other.OfficeKey, leaver]);

  // Looked at again as it stands, and made.
  await staff.goto(`/listings/${goes}/transfer?to=CHL${run}`);
  await expect(staff.getByTestId("transfer-to")).toHaveText(`Hands Other ${run} (brokerage ${other.OsmlsBrokerageKey})`);
  await review.getByLabel("Reason").fill("The seller goes with the agent");
  await review.getByLabel("Who authorized it").fill("Seller's release; both brokers by email");
  await review.getByRole("button", { name: `Transfer to Hands Other ${run}` }).click();
  await expect(staff).toHaveURL(new RegExp(`/listings/${goes}\\?notice=transferred`));
  expect(await agentOf(goes)).toEqual({ id: `CHL${run}`, b: other.OsmlsBrokerageKey });
  const row = staff.getByTestId("history-table").getByRole("row").filter({ hasText: "Brokerage" }).first();
  await expect(row).toContainText(`Hands Firm ${run} (brokerage ${firm.OsmlsBrokerageKey})`);
  await expect(row).toContainText(`Hands Other ${run} (brokerage ${other.OsmlsBrokerageKey})`);
  await expect(row.getByTestId("history-authorized-by")).toHaveText("Authorized by: Seller's release; both brokers by email");
  await expect(row).toContainText("The seller goes with the agent");
  // Nobody but staff has the review: not by its address either.
  expect((await b.request.get(`/listings/${stays}/transfer?to=CHT${run}`)).status()).toBe(404);

  // The broker gives the two that stay to another of her agents, in one go.
  await b.reload();
  await expect(inNeed).toContainText("2 listings");
  // Found by typing part of the member ID, among however many agents the brokerage has.
  const picker = inNeed.getByRole("combobox");
  await picker.fill(`cht${run}`);
  await b.getByRole("option", { name: `Agent CHT${run} (CHT${run})` }).click();
  await expect(picker).toHaveValue(`Agent CHT${run} (CHT${run}), Hands Firm ${run}`);
  await inNeed.getByLabel("Reason").fill("Left for another firm");
  await inNeed.getByRole("button", { name: "Reassign all" }).click();
  // The group goes with its listings, and what happened stays in view.
  await expect(b.getByText(/^\d+ listings? reassigned\.$/)).toBeVisible();
  await expect(b.getByTestId("none-in-need")).toBeVisible();
  for (const l of [stays, alsoStays]) expect(await agentOf(l)).toEqual({ id: `CHT${run}`, b: firm.OsmlsBrokerageKey });

  // On a listing itself she can reassign, and is not offered a transfer or another firm's agents.
  await b.goto(`/listings/${stays}`);
  await expect(b.getByTestId("transfer-form")).toHaveCount(0);
  const choices = await b.getByTestId("reassign-form").locator("option").allInnerTexts();
  expect(choices.some((o) => o.includes(`CHC${run}`))).toBe(true);
  expect(choices.some((o) => o.includes(`CHL${run}`) || o.includes("Hands Other"))).toBe(false);
  await b.getByTestId("reassign-form").locator('select[name="toAgent"]').selectOption({ label: `Agent CHC${run} (CHC${run}), Hands Firm ${run}` });
  await b.getByTestId("reassign-form").getByLabel("Reason").fill("Closer to the property");
  await b.getByTestId("reassign-form").getByRole("button", { name: "Reassign listing" }).click();
  await expect(b.getByTestId("reassign-form").getByRole("status")).toContainText("Listing reassigned.");
  expect((await agentOf(stays)).id).toBe(`CHC${run}`);
  // The new agent works it; history says who gave it to them, and as what.
  await c.goto(`/listings/${stays}`);
  await expect(c.getByRole("link", { name: "Edit listing" })).toBeVisible();
  await staff.goto(`/listings/${stays}`);
  const reassigned = staff.getByTestId("history-table").getByRole("row").filter({ hasText: "Listing Agent" }).first();
  await expect(reassigned).toContainText(`CHB${run}`);
  await expect(reassigned.getByTestId("history-capacity")).toHaveText("As Responsible Broker");
  await expect(reassigned).toContainText("Closer to the property");
  for (const p of [b, c, staff]) await p.context().close();
});

test("an agent names an assistant, who works the agent's listing on their behalf and nobody else's; the agent ends it and the open session loses it", async ({ browser }) => {
  const { rows: [firm] } = await db.query(`insert into "Office" ("OfficeMlsId", "OfficeName") values ($1, $2) returning "OfficeKey", "OsmlsBrokerageKey"`, [`AS${run}`, `Assist Firm ${run}`]);
  const emails = { agent: `as-agent-${run}@osmls.example`, helper: `as-helper-${run}@osmls.example`, other: `as-other-${run}@osmls.example` };
  const agent = await insertAgent(emails.agent, `ASA${run}`, firm.OfficeKey);
  const helper = await insertAgent(emails.helper, `ASH${run}`, firm.OfficeKey);
  // The assistant is brokerage staff: not an agent, with no listings and no position of their own.
  await db.query(`update "Member" set "OsmlsRole" = 'brokerage' where "MemberKey" = $1`, [helper]);
  const other = await insertAgent(emails.other, `ASO${run}`, firm.OfficeKey);
  const [theirs, someoneElses] = [await insertListing("91", agent, firm.OfficeKey), await insertListing("92", other, firm.OfficeKey)];
  for (const l of [theirs, someoneElses]) await db.query(`insert into "OsmlsListingAgreement" ("ListingKey", "ExpirationDate") values ($1, '2999-12-31')`, [l]);
  // This MLS lets an agent name their own assistant. The rule is put back at the end.
  const { rows: [was] } = await db.query(`select "Version", "AppointedBy" from "OsmlsAssistantSettings" order by "Version" desc limit 1`);
  await db.query(`insert into "OsmlsAssistantSettings" ("Version", "AppointedBy", "Reason") values ($1, 'Agent', 'Browser test')`, [was.Version + 1]);
  const page = async (email: string) => {
    const p = await (await browser.newContext()).newPage();
    await signIn(p, email);
    return p;
  };
  try {
    // Before: the helper can change neither listing, and is not shown when either agreement ends.
    const h = await page(emails.helper);
    await h.goto(`/listings/${theirs}`);
    await expect(h.getByRole("link", { name: "Edit listing" })).toHaveCount(0);
    await expect(h.getByText("Listing agreement expires")).toHaveCount(0);

    const a = await page(emails.agent);
    await a.goto("/search?mine=1&s=1");
    await a.getByRole("link", { name: "Assistants" }).click();
    const mine = a.getByTestId("my-assistants");
    await mine.locator('select[name="assistantKey"]').selectOption({ label: `Agent ASH${run} (ASH${run}), Brokerage staff` });
    await mine.getByRole("button", { name: "Make them my assistant" }).click();
    await expect(mine.getByRole("listitem")).toContainText(`Agent ASH${run} (ASH${run})`);

    // The assistant's page lists the agent and the agent's listing, and they work on it.
    // Brokerage staff have it in the menu.
    await h.goto("/search");
    await h.locator("header").getByRole("link", { name: "Assistants" }).click();
    await expect(h.getByTestId("assisting")).toContainText(`Agent ASA${run} (ASA${run})`);
    await h.getByTestId("assisting").getByRole("link").first().click();
    await expect(h).toHaveURL(new RegExp(`/listings/${theirs}$`));
    await expect(h.getByTestId("acting-capacity")).toHaveText(`You can work on this listing as assistant to Agent ASA${run}. What you change is recorded as yours, on their behalf.`);
    // An assistant is neither shown nor asked when the agreement ends, and the date stays as it was.
    await expect(h.getByText("Listing agreement expires")).toHaveCount(0);
    await h.getByRole("link", { name: "Edit listing" }).click();
    await expect(h.getByLabel("Listing agreement expires")).toHaveCount(0);
    expect(await h.content()).not.toContain("2999-12-31");
    await h.getByLabel("List price").fill("515000");
    await h.getByRole("button", { name: "Save changes" }).click();
    await expect(h.getByTestId("list-price")).toHaveText("$515,000");
    expect((await db.query(`select "ExpirationDate"::text as d from "OsmlsListingAgreement" where "ListingKey" = $1`, [theirs])).rows[0].d).toBe("2999-12-31");
    // A colleague's listing is not theirs to change, by the page or by its address.
    await h.goto(`/listings/${someoneElses}`);
    await expect(h.getByRole("link", { name: "Edit listing" })).toHaveCount(0);
    await expect(h.getByText("Listing agreement expires")).toHaveCount(0);
    await h.goto(`/listings/${someoneElses}/edit`);
    await expect(h).toHaveURL(new RegExp(`/listings/${someoneElses}$`));

    // History: the assistant's change, as assistant, on behalf of the agent.
    const staff = await page(STAFF);
    await staff.goto(`/listings/${theirs}`);
    const row = staff.getByTestId("history-table").getByRole("row").filter({ hasText: "List Price" }).first();
    await expect(row).toContainText(`ASH${run}`);
    await expect(row.getByTestId("history-capacity")).toHaveText(`As Assistant, on behalf of ASA${run}`);

    // The assistant has the edit form open when the agent ends the appointment: what they send saves nothing.
    await h.goto(`/listings/${theirs}/edit`);
    await h.getByLabel("List price").fill("1");
    await mine.getByRole("button", { name: "End" }).click();
    await expect(mine.getByText("You have none.")).toBeVisible();
    await h.getByRole("button", { name: "Save changes" }).click();
    await expect(h.getByRole("alert").first()).toContainText("Only the listing agent, someone with a position over it at its brokerage, or MLS staff can change this listing.");
    expect((await db.query(`select "ListPrice"::int as p from "Property" where "ListingKey" = $1`, [theirs])).rows[0].p).toBe(515000);
    await h.goto("/assistants");
    await expect(h.getByTestId("assisting")).toContainText("None.");
    for (const p of [a, h, staff]) await p.context().close();
  } finally {
    await db.query(`insert into "OsmlsAssistantSettings" ("Version", "AppointedBy", "Reason") select max("Version") + 1, $1, 'Browser test: restored' from "OsmlsAssistantSettings"`, [was.AppointedBy]);
  }
});

test("staff close an office in one sitting: its people moved or suspended, its listings kept with someone to work on them, or nothing at all", async ({ page }) => {
  const office = async (id: string, name: string, main: string | null = null) =>
    (await db.query(`insert into "Office" ("OfficeMlsId", "OfficeName", "MainOfficeKey") values ($1, $2, $3) returning "OfficeKey", "OsmlsBrokerageKey"`, [id, name, main])).rows[0];
  const main = await office(`CM${run}`, `Closing Main ${run}`);
  const closing = await office(`CC${run}`, `Closing Hilltop ${run}`, main.OfficeKey);
  const [stays, leaves] = [await insertAgent(`cl-stays-${run}@osmls.example`, `CLS${run}`, closing.OfficeKey), await insertAgent(`cl-leaves-${run}@osmls.example`, `CLL${run}`, closing.OfficeKey)];
  const taker = await insertAgent(`cl-taker-${run}@osmls.example`, `CLT${run}`, main.OfficeKey);
  const [staysListing, leavesListing] = [await insertListing("95", stays, closing.OfficeKey), await insertListing("96", leaves, closing.OfficeKey)];
  // A second listing of the agent who is leaving, so that theirs can be divided between two agents.
  const leavesSecond = await insertListing("98", leaves, closing.OfficeKey);
  const second = await insertAgent(`cl-second-${run}@osmls.example`, `CLU${run}`, main.OfficeKey);
  const state = async () => ({
    office: (await db.query(`select "OfficeStatus" as s from "Office" where "OfficeKey" = $1`, [closing.OfficeKey])).rows[0].s,
    people: (await db.query(`select "MemberMlsId" as id, "MemberStatus" as status, "OfficeKey" as office from "Member" where "MemberKey" = any($1) order by "MemberMlsId"`, [[stays, leaves]])).rows,
    listings: (await db.query(`select "ListAgentKey" as agent, "ListOfficeKey" as office from "Property" where "ListingKey" = any($1) order by "StreetNumber"`, [[staysListing, leavesListing]])).rows,
  });
  const before = await state();

  await signIn(page, STAFF);
  await page.goto(`/admin/offices/${closing.OfficeKey}`);
  await page.getByTestId("close-office-link").click();
  const people = page.getByTestId("closing-person");
  const row = (id: string) => people.filter({ hasText: id });
  const outcome = (id: string) => row(id).getByTestId("closing-outcome");
  const total = (what: string) => page.getByTestId(`closing-${what}`);
  const actions = page.getByTestId("closing-actions");
  const select = (id: string) => page.getByLabel(`Select Agent ${id}`).check();
  await expect(people).toHaveCount(2);

  // Nothing is chosen for staff: everyone is undecided, nobody is ticked, and there is nothing to press until someone is.
  await expect(page.getByTestId("closing-counts")).toHaveText("2 people · 3 open listings · 2 awaiting a decision");
  await expect(outcome(`CLS${run}`)).toHaveText("Undecided");
  await expect(actions).toContainText("Tick people below to move or suspend them.");
  await expect(actions.getByRole("button")).toHaveCount(0);
  await expect(page.getByTestId("closing-none-to-give")).toBeVisible();
  // Asked to review with nothing decided, it says what is missing and goes nowhere. Nothing is saved.
  await page.getByRole("button", { name: "Review closure" }).click();
  await expect(page.getByTestId("closing-unresolved")).toContainText("2 people are still undecided");
  // Said where the button was pressed, so it is seen without scrolling.
  await expect(page.getByTestId("closing-unresolved")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("closing-review")).toHaveCount(0);
  expect(await state()).toEqual(before);

  // Tick one and suspend them. Their row says so, the tick is gone, and their listing is now asked about.
  const decide = async () => {
    await select(`CLL${run}`);
    await expect(actions).toContainText("1 selected");
    await actions.getByRole("button", { name: "Suspend" }).click();
    await expect(actions).not.toContainText("selected");
    await expect(outcome(`CLL${run}`)).toHaveText("Suspend. 2 of 2 listings still need a new agent, below.");
    // Everyone still undecided, in one press, to the main office.
    await actions.getByRole("button", { name: "Select the remaining 1" }).click();
    await expect(actions).toContainText("1 selected");
    await actions.getByRole("button", { name: `Move to Closing Main ${run}` }).click();
  };
  await decide();
  await expect(outcome(`CLS${run}`)).toHaveText(`Move to Closing Main ${run}. 1 listing moves with them.`);
  await expect(page.getByTestId("closing-counts")).toContainText("0 awaiting a decision");
  await expect(actions.getByRole("button", { name: /Select the remaining/ })).toHaveCount(0);
  await expect(total("people-moving")).toHaveText("1");
  await expect(total("people-suspended")).toHaveText("1");
  await expect(total("still-to-decide")).toHaveText("2");

  // The review waits for the suspended agent's listing to be given to someone.
  await page.getByRole("button", { name: "Review closure" }).click();
  await expect(page.getByTestId("closing-unresolved")).toContainText("2 listings still need a new agent");
  // Said where the button was pressed, so it is seen without scrolling.
  await expect(page.getByTestId("closing-unresolved")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("closing-review")).toHaveCount(0);
  // The suspended agent's two listings are listed, with the same ticking as people. One goes to one agent, the rest to another.
  const toGive = page.getByTestId("closing-listing");
  const listingActions = page.getByTestId("closing-listing-actions");
  const recipient = listingActions.getByRole("combobox", { name: "Agent to give the ticked listings to" });
  // By the keyboard alone: typed, the first match taken with Enter, and the button reached with Tab.
  const giveTo = async (memberId: string) => {
    await recipient.fill(memberId.toLowerCase());
    await expect(page.getByRole("option")).toHaveCount(1);
    await recipient.press("Enter");
    await expect(recipient).toHaveValue(new RegExp(`\\(${memberId}\\)`));
    await recipient.press("Tab");
    await expect(listingActions.getByRole("button", { name: "Give to this agent" })).toBeFocused();
    await page.keyboard.press("Enter");
  };
  const chooseTaker = async () => {
    await expect(toGive).toHaveCount(2);
    await expect(page.getByTestId("closing-listing-counts")).toHaveText("2 listings need a new agent · 2 still to give");
    await toGive.first().getByRole("checkbox").check();
    await expect(listingActions).toContainText("1 selected");
    await giveTo(`CLT${run}`);
    // What the button did is said back, and the row shows who takes it.
    await expect(page.getByTestId("closing-given")).toHaveText(`1 listing will go to Agent CLT${run}. Nothing is saved until you confirm the closure.`);
    await expect(page.getByTestId("closing-listings-complete")).toHaveCount(0);
    await expect(toGive.first().getByTestId("closing-recipient")).toHaveText(`Agent CLT${run}`);
    await expect(outcome(`CLL${run}`)).toHaveText("Suspend. 1 of 2 listings still needs a new agent, below.");
    await listingActions.getByRole("button", { name: "Select the remaining 1" }).click();
    await giveTo(`CLU${run}`);
    await expect(toGive.nth(1).getByTestId("closing-recipient")).toHaveText(`Agent CLU${run}`);
  };
  // An agent chosen to take listings, and then marked for suspension before they are given: no longer chosen, and nothing to press.
  await toGive.first().getByRole("checkbox").check();
  // What is typed matches nobody, then somebody; Escape closes the list and leaves nobody chosen.
  await recipient.fill("nobody by this name");
  await expect(page.getByRole("listbox")).toContainText("No agent matches that.");
  await recipient.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(recipient).toHaveValue("");
  await expect(listingActions.getByRole("button", { name: "Give to this agent" })).toBeDisabled();
  await recipient.fill(`CLS${run}`);
  await page.getByRole("option", { name: `Agent CLS${run}` }).click();
  await expect(listingActions.getByRole("button", { name: "Give to this agent" })).toBeEnabled();
  await select(`CLS${run}`);
  await actions.getByRole("button", { name: "Suspend" }).click();
  await expect(recipient).toHaveValue("");
  await expect(listingActions.getByRole("button", { name: "Give to this agent" })).toBeDisabled();
  await select(`CLS${run}`);
  await actions.getByRole("button", { name: `Move to Closing Main ${run}` }).click();
  await listingActions.getByRole("button", { name: "Clear selection" }).click();

  await chooseTaker();
  await expect(outcome(`CLL${run}`)).toHaveText("Suspend. 2 listings given to other agents, below.");
  await expect(page.getByTestId("closing-listing-counts")).toHaveText("All 2 listings have a new agent chosen.");
  await expect(page.getByTestId("closing-listings-complete")).toHaveText("Complete");
  await expect(total("listings-given-to-another-agent")).toHaveText("2");
  await expect(total("still-to-decide")).toHaveText("0");

  // A decision is changed the same way it was made: tick, and say again.
  await select(`CLS${run}`);
  await actions.getByRole("button", { name: "Suspend" }).click();
  await expect(outcome(`CLS${run}`)).toContainText("Suspend.");
  await select(`CLS${run}`);
  await actions.getByRole("button", { name: `Move to Closing Main ${run}` }).click();
  await expect(outcome(`CLS${run}`)).toHaveText(`Move to Closing Main ${run}. 1 listing moves with them.`);

  // The review says in words what will happen. Nothing has been saved, and going back changes nothing either.
  await page.getByRole("button", { name: "Review closure" }).click();
  const review = page.getByTestId("closing-review");
  await expect(review).toContainText(`Move to Closing Main ${run}: Agent CLS${run}. Their listings move with them.`);
  await expect(review).toContainText(`Suspend: Agent CLL${run}.`);
  await expect(review.getByTestId("closing-review-given")).toHaveCount(2);
  await expect(review).toContainText(`Give to Agent CLT${run}:`);
  await expect(review).toContainText(`Give to Agent CLU${run}:`);
  expect(await state()).toEqual(before);
  await review.getByRole("button", { name: "Go back and change" }).click();
  await expect(people).toHaveCount(2);
  await expect(outcome(`CLL${run}`)).toHaveText("Suspend. 2 listings given to other agents, below.");

  // Meanwhile a listing is entered in the office. What staff then confirm is of an office that has changed: nothing is saved.
  const late = await insertListing("97", stays, closing.OfficeKey);
  await page.getByRole("button", { name: "Review closure" }).click();
  await review.getByLabel("Reason, recorded on every change").fill("Hilltop closed");
  await review.getByRole("button", { name: "Confirm office closure" }).click();
  await expect(page.getByText("have changed since you looked. Nothing was saved.").first()).toBeVisible();
  expect(await state()).toEqual(before);

  // The screen is drawn again as things are, with nothing carried over from before, and gone through again.
  await expect(page.getByTestId("closing-counts")).toHaveText("2 people · 4 open listings · 2 awaiting a decision");
  await decide();
  await expect(outcome(`CLS${run}`)).toHaveText(`Move to Closing Main ${run}. 2 listings move with them.`);
  await chooseTaker();
  await page.getByRole("button", { name: "Review closure" }).click();
  await review.getByLabel("Reason, recorded on every change").fill("Hilltop closed");
  await review.getByRole("button", { name: "Confirm office closure" }).click();
  await expect(page.getByTestId("office-closed")).toHaveText("Office closed. 1 moved, 1 suspended. 2 listings went with their agents, and 2 were given to another agent.");
  await expect(page.getByTestId("office-status")).toHaveText("Inactive");
  expect(await state()).toEqual({
    office: "Inactive",
    people: [{ id: `CLL${run}`, status: "Inactive", office: closing.OfficeKey }, { id: `CLS${run}`, status: "Active", office: main.OfficeKey }],
    listings: [{ agent: stays, office: main.OfficeKey }, { agent: taker, office: main.OfficeKey }],
  });
  // The leaver's second listing went to the other agent: one agent's listings, divided between two.
  expect((await db.query(`select "ListAgentKey" as agent from "Property" where "ListingKey" = $1`, [leavesSecond])).rows[0].agent).toBe(second);
  expect((await db.query(`select "ListAgentKey" as agent, "ListOfficeKey" as office from "Property" where "ListingKey" = $1`, [late])).rows[0]).toEqual({ agent: stays, office: main.OfficeKey });
  // Every change carries the one reason.
  const { rows } = await db.query(
    `select distinct "OsmlsCorrectionReason" as r from "HistoryTransactional" where "ResourceRecordKey" = any($1) and "ModificationTimestamp" > now() - interval '5 minutes' and "ChangeType" in ('Office Move', 'Suspended', 'Reassigned', 'Deactivated')`,
    [[stays, leaves, staysListing, leavesListing, leavesSecond, late, closing.OfficeKey]],
  );
  expect(rows.map((r) => r.r)).toEqual(["Hilltop closed"]);
  // The page for closing is gone for an office already closed, and was never there for an agent.
  await page.goto(`/admin/offices/${closing.OfficeKey}/close`);
  await expect(page.getByTestId("closing-stopped")).toContainText("is already inactive.");
});
