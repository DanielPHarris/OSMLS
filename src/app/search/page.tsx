import Link from "next/link";
import { holdsManagingPosition } from "@/lib/changing-hands";
import { Message } from "@/components/messages";
import { ActionForm } from "@/components/action-form";
import { RetiredFieldsNotice } from "@/components/described-fields";
import { ReportLinks } from "@/components/report-view";
import { SearchControls } from "@/components/search-controls";
import { SearchMap } from "@/components/search-map";
import { StatusBadge } from "@/components/status-badge";
import { TickGuard } from "@/components/tick-guard";
import { can } from "@/lib/access";
import { listFieldDefinitions } from "@/lib/field-definitions";
import { formatDate, formatMoney } from "@/lib/format";
import { answerAsText, answersOf, displayAnswer, retiredIn } from "@/lib/listing-fields";
import { CLOSED_WITHIN, SEARCH_SORTS, countUnanswered, hasListings, parseBounds, searchListings } from "@/lib/listings";
import { PROPERTY_TYPES, STANDARD_STATUSES } from "@/lib/lookups";
import { getMapConfig } from "@/lib/map-config";
import { monthlyDues } from "@/lib/rules/field-relations";
import { MAX_SAVED_NAME_LENGTH, SEARCH_PAGE_SIZE } from "@/lib/rules/local";
import { listCollections, openSavedSearch } from "@/lib/saved-work";
import { DEFAULT_CRITERIA, criteriaFromParams, criteriaToFilters, criteriaToParams } from "@/lib/search-criteria";
import { searchFields } from "@/lib/search-fields";
import { requireMember } from "@/lib/session";
import { addToCollectionAction } from "../saved-work-actions";

type Params = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
const count = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

export default async function SearchPage({ searchParams }: { searchParams: Promise<Params> }) {
  const current = await requireMember();
  const p = await searchParams;
  // Everything the search is asked for comes through this one definition.
  const definitions = await listFieldDefinitions();
  const criteria = criteriaFromParams(p, definitions);
  const filters = criteriaToFilters(criteria, current);
  const query = criteriaToParams(criteria).toString();
  const mine = criteria.mine && current.OsmlsRole === "agent";
  const bounds = parseBounds(criteria.bounds);

  // Listings that left one question blank are looked at apart from the matches.
  const blank = await countUnanswered(filters, definitions);
  const showBlank = one(p.blank) === "1" && blank.total > 0;
  // One page is read at a time. A page past the end, as when listings have left the search since, is the last one.
  const readPage = (n: number) =>
    searchListings(filters, { limit: SEARCH_PAGE_SIZE, offset: (n - 1) * SEARCH_PAGE_SIZE, unanswered: showBlank ? definitions : undefined });
  const lastPage = (total: number) => Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
  const asked = Number(one(p.page));
  let pageNumber = Number.isInteger(asked) && asked > 0 && asked <= 1_000_000 ? asked : 1;
  let found = await readPage(pageNumber);
  if (pageNumber > lastPage(found.total)) {
    pageNumber = lastPage(found.total);
    found = await readPage(pageNumber);
  }
  const matching = showBlank ? (await searchListings(filters, { limit: 0 })).total : found.total;
  const { rows, total, withoutLocation } = found;
  const first = (pageNumber - 1) * SEARCH_PAGE_SIZE;

  // The saved search this page was opened from, if it is this member's. Someone
  // else's key, or a made-up one, is simply not a saved search here.
  const opened = one(p.saved) ? await openSavedSearch(current, one(p.saved)) : null;
  // Only on arrival from "Run": which stored criteria had to be dropped.
  const ignored = opened && p.ran !== undefined ? opened.ignored : [];
  const notice = { "search-saved": "Search saved.", "search-updated": "Saved search updated." }[one(p.notice) ?? ""];
  const collections = await listCollections(current);

  const fields = searchFields({
    definitions,
    inUse: Object.keys(criteria.fields ?? {}),
    duesInUse: criteria.minMonthlyDues != null || criteria.maxMonthlyDues != null,
    statuses: STANDARD_STATUSES,
    propertyTypes: PROPERTY_TYPES,
    closedWithin: CLOSED_WITHIN,
  });
  const start = criteriaToParams({ ...DEFAULT_CRITERIA, mine }).toString();
  const unsorted = criteriaToParams({ ...criteria, sort: "changed" }).toString();

  /** This page with something changed about what is shown, and nothing about what is searched. */
  const address = (changes: Record<string, string | null>) => {
    const params = new URLSearchParams(query);
    if (opened) params.set("saved", opened.savedSearch.SavedSearchKey);
    if (showBlank) params.set("blank", "1");
    for (const [name, value] of Object.entries(changes)) if (value === null) params.delete(name); else params.set(name, value);
    return params.toString();
  };

  const left = blank.questions.length === 1 ? `did not answer “${blank.questions[0].label}”` : "left one answer blank";
  const matches = unsorted === start ? "listing" : "matching listing";
  const empty = total === 0 && !(await hasListings(filters.seenAs));
  const heading = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div>
        <h1 className={mine ? "text-sm font-semibold text-muted" : "sr-only"}>{mine ? "My listings" : "Search listings"}</h1>
        {mine && (
          <p className="flex flex-wrap gap-x-3 text-sm" data-testid="my-brokerage-links">
            <Link href="/assistants" className="text-brand underline">
              Assistants
            </Link>
            {/* For a responsible broker or manager: the listings they answer for whose agent cannot act. */}
            {holdsManagingPosition(current) && (
              <Link href="/brokerage" className="text-brand underline">
                Listings needing an agent
              </Link>
            )}
          </p>
        )}
        <p role="status" className="text-xl font-bold" data-testid="result-count">
          {showBlank ? `${count(total, "listing")} that ${left}` : empty ? "No listings yet" : total === 0 ? "No listings match" : count(total, matches)}
        </p>
        {showBlank && <p className="text-sm text-muted">{total === 1 ? "It fits" : "They fit"} everything else.</p>}
        {withoutLocation > 0 && (
          <p className="text-sm text-muted" data-testid="location-note">
            {bounds
              ? `${count(withoutLocation, "more listing")} without a location cannot be placed inside the map area`
              : `${(total - withoutLocation).toLocaleString("en-US")} on the map · ${withoutLocation.toLocaleString("en-US")} without a location`}
          </p>
        )}
      </div>
      {blank.total > 0 && (
        <Link
          href={`/search?${address({ blank: showBlank ? null : "1" })}`}
          scroll={false}
          data-testid="blank-answers"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-brand underline"
        >
          {showBlank ? `Back to ${count(matching, "matching listing")}` : `${blank.total.toLocaleString("en-US")} more ${left}`}
        </Link>
      )}
    </div>
  );

  /** What the search asked of a listing, beyond what every row shows, and how the listing answers. */
  const answersAsked = (listing: (typeof rows)[number]["listing"]): string[] => {
    const answers = answersOf(listing);
    const dues = criteria.minMonthlyDues != null || criteria.maxMonthlyDues != null ? monthlyDues(listing) : null;
    return [
      ...(listing.LotSizeAcres != null && (criteria.minLotSizeAcres != null || criteria.maxLotSizeAcres != null) ? [`Lot: ${listing.LotSizeAcres} acres`] : []),
      ...(listing.YearBuilt != null && (criteria.minYearBuilt != null || criteria.maxYearBuilt != null) ? [`Built ${listing.YearBuilt}`] : []),
      ...(dues != null ? [`Association dues: ${formatMoney(dues)} a month`] : []),
      ...definitions.flatMap((d) =>
        criteria.fields?.[d.name] && answers[d.name] !== undefined ? [`${d.label}: ${displayAnswer(d, answerAsText(answers[d.name]))}`] : [],
      ),
    ];
  };

  const list = (
    <TickGuard>
      {rows.length === 0 ? (
        <div className="card py-10 text-center">
          {empty ? (
            <>
              <p className="font-semibold">There are no listings yet</p>
              <p className="mt-1 text-sm text-muted">
                {current.OsmlsRole === "agent" ? (
                  <>
                    Begin the first one with{" "}
                    <Link href="/drafts/new" prefetch={false} className="text-brand underline">
                      New listing
                    </Link>
                    .
                  </>
                ) : (
                  <>
                    They appear here as agents publish them.
                    {/* Only what this member may open. */}
                    {can(current, "offices") && can(current, "members")
                      ? " A new MLS begins with its offices, and then its agents, both under Administration."
                      : can(current, "offices")
                        ? " A new MLS begins with its offices, under Administration."
                        : can(current, "members")
                          ? " Agents are added under Administration, then Members, once they have an office."
                          : ""}
                  </>
                )}
              </p>
            </>
          ) : (
            <>
              <p className="font-semibold">No listings match</p>
              <p className="mt-1 text-sm text-muted">Change or remove a filter above{blank.total > 0 ? `, or look at the ${blank.total.toLocaleString("en-US")} that ${left}` : ""}.</p>
            </>
          )}
        </div>
      ) : (
        <>
          {!showBlank && (
            <details className="mb-2 text-sm">
              <summary className="cursor-pointer text-brand">Print or export</summary>
              <div className="mt-2 flex flex-wrap gap-2">
                <ReportLinks href={(copy) => `/reports/search?${query}&copy=${copy}`} />
                <Link href={`/exports/search?${query}&kind=agent`} className="btn-secondary">Export agent CSV</Link>
                <Link href={`/exports/search?${query}&kind=client`} className="btn-secondary">Export client CSV</Link>
              </div>
            </details>
          )}
          <ul className="overflow-hidden rounded-lg border border-line bg-white" data-testid="results">
            {rows.map(({ listing, agentName, officeName, firstPhotoKey, marketTime, unanswered }) => (
              <li key={listing.ListingKey} data-result={listing.ListingKey} className="flex gap-3 border-b border-line p-3 last:border-0">
                <input
                  type="checkbox"
                  name="listing"
                  value={listing.ListingKey}
                  form="add-to-collection"
                  className="mt-1 size-4 shrink-0 accent-brand"
                  aria-label={`Tick ${listing.ListingId} to add to a collection`}
                />
                {firstPhotoKey ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/media/${firstPhotoKey}`} alt="" loading="lazy" className="h-16 w-20 shrink-0 rounded object-cover" />
                ) : (
                  <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded bg-paper text-xs text-muted">No photo</div>
                )}
                <div className="flex min-w-0 grow flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
                  <div className="min-w-0">
                    <p>
                      <Link href={`/listings/${listing.ListingKey}`} className="font-semibold text-brand underline">{listing.ListingId}</Link>
                      <span className="text-muted"> · {listing.PropertyType}</span>
                    </p>
                    <p className="font-medium">{listing.UnparsedAddress}</p>
                    <p className="text-muted">
                      {[
                        listing.BedroomsTotal != null && `${listing.BedroomsTotal} bed`,
                        listing.BathroomsTotalInteger != null && `${listing.BathroomsTotalInteger} bath`,
                        listing.LivingArea != null && `${listing.LivingArea.toLocaleString("en-US")} sq ft`,
                        listing.LivingArea == null && listing.LotSizeAcres != null && `${listing.LotSizeAcres} acres`,
                        listing.Latitude == null && "No map location",
                      ].filter(Boolean).join(" · ")}
                    </p>
                    <p className="text-xs text-muted">{agentName} · {officeName}</p>
                    <p className="flex flex-wrap gap-1 text-xs">
                      {answersAsked(listing).map((a) => <span key={a} className="rounded border border-line px-1.5 py-0.5">{a}</span>)}
                      {unanswered && <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5">{unanswered}: not answered</span>}
                    </p>
                  </div>
                  <div className="sm:text-right">
                    <p className="text-base font-bold">{formatMoney(listing.ListPrice)}</p>
                    <StatusBadge status={listing.StandardStatus} />
                    {listing.StandardStatus === "Closed" && (
                      <p className="text-xs text-muted">Closed {formatMoney(listing.ClosePrice)} on {formatDate(listing.CloseDate)}</p>
                    )}
                    <p className="text-xs text-muted" title="Days on market / cumulative days on market" data-testid="market-time">
                      DOM {marketTime.daysOnMarket} / CDOM {marketTime.cumulativeDaysOnMarket}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {total > SEARCH_PAGE_SIZE && (
            <nav aria-label="Pages of results" className="flex flex-wrap items-center justify-center gap-3 py-4 text-sm">
              {pageNumber > 1 && <Link href={`/search?${address({ page: pageNumber > 2 ? String(pageNumber - 1) : null })}`} className="btn-secondary">Previous</Link>}
              <span className="text-muted" data-testid="page-of-results">
                {(first + 1).toLocaleString("en-US")} to {(first + rows.length).toLocaleString("en-US")} of {total.toLocaleString("en-US")}
              </span>
              {pageNumber < lastPage(total) && <Link href={`/search?${address({ page: String(pageNumber + 1) })}`} className="btn-secondary">Next</Link>}
            </nav>
          )}
          {/* On show once something is ticked: see .ticked in globals.css. */}
          <ActionForm action={addToCollectionAction} id="add-to-collection" className="ticked">
            {collections.length === 0 ? (
              <Link href="/collections" className="text-brand underline">Create a collection to add these to</Link>
            ) : (
              <>
                <label className="flex items-center gap-2">
                  Add ticked listings to
                  <select name="collection" className="select" defaultValue="" required>
                    <option value="" disabled>Choose a collection</option>
                    {collections.map(({ collection }) => (
                      <option key={collection.CollectionKey} value={collection.CollectionKey}>{collection.CollectionName}</option>
                    ))}
                  </select>
                </label>
                <button className="btn !py-1.5">Add to collection</button>
              </>
            )}
          </ActionForm>
        </>
      )}
    </TickGuard>
  );

  return (
    <>
      {ignored.length > 0 && (
        <Message tone="attention" className="mb-3" testId="ignored-criteria">
          Some of what this search was saved with is no longer available and was ignored: {ignored.join(", ")}. The results
          below may be wider than you expect. Choose &ldquo;Save search&rdquo; and update it to save the search as it is now.
        </Message>
      )}
      <RetiredFieldsNotice retired={retiredIn(definitions, criteria.fields)} />
      <SearchControls
        fields={fields}
        query={query}
        startOver={mine ? "/search?mine=1&s=1" : "/search"}
        atStart={unsorted === start}
        saved={opened ? { key: opened.savedSearch.SavedSearchKey, name: opened.savedSearch.SavedSearchName } : null}
        notice={notice}
        sorts={SEARCH_SORTS}
        total={matching}
        nameLimit={MAX_SAVED_NAME_LENGTH}
        heading={heading}
        list={list}
        map={<SearchMap config={getMapConfig()} query={`${query}${showBlank ? "&blank=1" : ""}`} keep={address({})} activeBounds={bounds ?? null} />}
      />
    </>
  );
}
