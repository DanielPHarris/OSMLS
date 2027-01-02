import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  primaryKey,
  uniqueIndex,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgSequence,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  DOCUMENT_PERMISSIONS,
  FLAG_CATEGORIES,
  FLAG_STATES,
  MEDIA_CATEGORIES,
  MEMBER_STATUSES,
  OFFICE_STATUSES,
  POSITIONS,
  PROPERTY_TYPES,
  ROLES,
  BUYER_REPRESENTATIONS,
  SEEN_BY,
  STANDARD_STATUSES,
  sqlList,
} from "../lib/lookups";

/*
 * Tables and columns are named after the RESO Data Dictionary 2.1 resources and
 * fields (Property, Member, Office, Media, HistoryTransactional).
 * Columns that are not in the Data Dictionary start with "Osmls".
 * The lower-case tables at the bottom belong to the sign-in library.
 */

const timestamptz = () => timestamp({ withTimezone: true, mode: "date" });

/** Stands for a brokerage not named in an insert. The database replaces it before the row is stored (migration 0025). */
const NOT_GIVEN = sql`'00000000-0000-0000-0000-000000000000'::uuid`;

/*
 * A parcel number, and a ZIP code or street number, as they are compared to find
 * a property's earlier listings (market-time.ts). Two indexes on Property are
 * written with these, and so is the query that uses them: an index serves only
 * a condition written exactly as it is.
 */
export const parcelForMatching = (parcelNumber: SQL): SQL => sql`upper(regexp_replace(coalesce(${parcelNumber}, ''), '[^A-Za-z0-9]', '', 'g'))`;
export const addressPartForMatching = (part: SQL): SQL => sql`lower(trim(${part}))`;

/**
 * A brokerage: the firm that holds listing agreements, and that offices belong
 * to. It is a record of its own, and not worked out from how offices are
 * grouped, so that regrouping offices can never move a listing from one firm
 * to another. A listing names the brokerage that holds it (Property).
 */
export const brokerage = pgTable("OsmlsBrokerage", {
  BrokerageKey: uuid().primaryKey().defaultRandom(),
  BrokerageName: text().notNull(),
  OriginalEntryTimestamp: timestamptz().notNull().defaultNow(),
  ModificationTimestamp: timestamptz().notNull().defaultNow(),
});

export const office = pgTable(
  "Office",
  {
    OfficeKey: uuid().primaryKey().defaultRandom(),
    OfficeMlsId: text().notNull().unique(),
    OfficeName: text().notNull(),
    // Null for a brokerage's main office; otherwise points at it. A brokerage is
    // one level deep: a branch's main office is itself a main office. That, and
    // the rules tying an office's status to its agents and branches, are kept by
    // src/lib/offices.ts, which makes every such change one at a time.
    MainOfficeKey: uuid().references((): AnyPgColumn => office.OfficeKey),
    // The brokerage this office belongs to. A branch belongs to its main office's (offices.ts keeps that so).
    // Left out of an insert, the database fills it in: the main office's brokerage, or a new one named for the
    // office (migration 0025). NOT_GIVEN is how "left out" reaches the database.
    OsmlsBrokerageKey: uuid()
      .notNull()
      .default(NOT_GIVEN)
      .references(() => brokerage.BrokerageKey),
    OfficeStatus: text().notNull().default("Active"),
    OfficePhone: text(),
    OfficeCity: text(),
    OfficeStateOrProvince: text(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    check("Office_OfficeStatus_valid", sql.raw(`"OfficeStatus" IN (${sqlList(OFFICE_STATUSES)})`)),
    check("Office_not_its_own_main", sql`${t.MainOfficeKey} IS NULL OR ${t.MainOfficeKey} <> ${t.OfficeKey}`),
  ],
);

export const member = pgTable(
  "Member",
  {
    MemberKey: uuid().primaryKey().defaultRandom(),
    MemberMlsId: text().notNull().unique(),
    MemberFirstName: text().notNull(),
    MemberLastName: text().notNull(),
    MemberFullName: text().notNull(),
    MemberEmail: text().notNull().unique(),
    MemberDirectPhone: text(),
    MemberStatus: text().notNull().default("Active"),
    // Null for MLS staff.
    OfficeKey: uuid().references(() => office.OfficeKey),
    OsmlsRole: text().notNull(),
    // What a staff account may administer (CAPABILITIES). Counts only while the account is active staff.
    OsmlsCapabilities: text().array().notNull().default(sql`'{}'::text[]`),
    OsmlsUserId: text()
      .notNull()
      .unique()
      .references(() => user.id),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  () => [
    check("Member_MemberStatus_valid", sql.raw(`"MemberStatus" IN (${sqlList(MEMBER_STATUSES)})`)),
    check("Member_OsmlsRole_valid", sql.raw(`"OsmlsRole" IN (${sqlList(ROLES)})`)),
  ],
);

/*
 * The market-time settings. Every change adds a row and none is ever altered,
 * so this is both the settings and their history: the highest Version is in
 * force. A save names the version it follows, so of two saves made from the
 * same version only one can be stored.
 */
export const marketTimeSettings = pgTable(
  "OsmlsMarketTimeSettings",
  {
    Version: integer().primaryKey(),
    AccumulatingStatuses: text().array().notNull(),
    RelistingGapDays: integer().notNull(),
    BrokerageChangeResets: boolean().notNull(),
    AddressFallback: boolean().notNull(),
    GapEndpoint: text().notNull(),
    TimeZone: text().notNull(),
    // Null only for the first version, which the installation makes.
    ChangedByMemberKey: uuid().references(() => member.MemberKey),
    Reason: text(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  () => [check("OsmlsMarketTimeSettings_GapEndpoint_valid", sql.raw(`"GapEndpoint" IN ('entered', 'onMarket')`))],
);

/*
 * Listing fields that are described as data (src/lib/listing-fields.ts). A row
 * is never deleted: a field no longer wanted is retired, because listings, their
 * history and saved searches may still refer to it. Answers are kept in
 * Property.OsmlsLocalFields under FieldName.
 */
export const fieldDefinition = pgTable(
  "OsmlsFieldDefinition",
  {
    FieldName: text().primaryKey(),
    DisplayName: text().notNull(),
    Kind: text().notNull(),
    Choices: text().array().notNull().default(sql`'{}'::text[]`),
    // For a number, what it goes up in: 1 for whole numbers, 0.5 for halves.
    Increment: numeric({ mode: "number" }),
    Minimum: numeric({ mode: "number" }),
    Maximum: numeric({ mode: "number" }),
    PropertyTypes: text().array().notNull(),
    // Whether the search page offers it by itself. Not for a fee, which means nothing without how often it is paid.
    Searchable: boolean().notNull().default(true),
    Retired: boolean().notNull().default(false),
    // The part of the entry form it is asked in: any name the MLS likes. Null is "More about the property".
    Section: text(),
    // The order fields are asked in: the order they were added.
    Position: serial().notNull(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    check("OsmlsFieldDefinition_FieldName_valid", sql.raw(`"FieldName" ~ '^[A-Z][A-Za-z0-9]{1,63}$'`)),
    check("OsmlsFieldDefinition_Kind_valid", sql.raw(`"Kind" IN ('number', 'amount', 'boolean', 'choice')`)),
    check("OsmlsFieldDefinition_choices_for_a_choice", sql`(${t.Kind} = 'choice') = (cardinality(${t.Choices}) > 0)`),
    check("OsmlsFieldDefinition_increment_for_a_number", sql`(${t.Kind} = 'number') = (${t.Increment} IS NOT NULL)`),
    check("OsmlsFieldDefinition_Increment_positive", sql`${t.Increment} > 0`),
    check("OsmlsFieldDefinition_applies_somewhere", sql`cardinality(${t.PropertyTypes}) > 0`),
  ],
);

export const listingIdSeq = pgSequence("listing_id_seq", { startWith: 1000001 });

export const property = pgTable(
  "Property",
  {
    ListingKey: uuid().primaryKey().defaultRandom(),
    // The MLS number shown to users.
    ListingId: text()
      .notNull()
      .unique()
      .default(sql`'OS' || nextval('listing_id_seq')::text`),
    StandardStatus: text().notNull(),
    PropertyType: text().notNull(),

    ListPrice: numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
    OriginalListPrice: numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
    ClosePrice: numeric({ precision: 14, scale: 2, mode: "number" }),
    CloseDate: date({ mode: "string" }),
    ListingContractDate: date({ mode: "string" }).notNull(),
    OnMarketDate: date({ mode: "string" }),

    StreetNumber: text().notNull(),
    StreetName: text().notNull(),
    UnitNumber: text(),
    City: text().notNull(),
    StateOrProvince: text().notNull(),
    PostalCode: text().notNull(),
    UnparsedAddress: text().notNull(),
    // With the state, the jurisdiction that issued the parcel number.
    CountyOrParish: text(),
    // Unique only within its county and state. Used to recognise a relisting.
    ParcelNumber: text(),
    // Where the pin sits on the map. Both are set, or neither.
    Latitude: numeric({ precision: 9, scale: 6, mode: "number" }),
    Longitude: numeric({ precision: 9, scale: 6, mode: "number" }),

    // Null only where they are not asked: see TYPES_WITHOUT_ROOMS in src/lib/rules/local.ts.
    BedroomsTotal: integer(),
    BathroomsTotalInteger: integer(),
    LivingArea: integer(),
    LotSizeAcres: numeric({ precision: 10, scale: 3, mode: "number" }),
    YearBuilt: integer(),
    PublicRemarks: text(),

    // How the property is shown. Restricted: see src/lib/access.ts.
    ShowingInstructions: text(),
    ShowingRequirements: text().array().notNull().default(sql`'{}'::text[]`),
    ShowingContactName: text(),
    ShowingContactPhone: text(),
    ShowingContactType: text().array().notNull().default(sql`'{}'::text[]`),
    LockBoxType: text().array().notNull().default(sql`'{}'::text[]`),
    LockBoxLocation: text(),

    ListAgentKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    ListOfficeKey: uuid()
      .notNull()
      .references(() => office.OfficeKey),
    // The brokerage that holds the listing agreement. Three separate facts: this, the office that services the
    // listing (ListOfficeKey), and the agent assigned to it (ListAgentKey). It is set when the listing is made, to
    // its office's brokerage, and after that changes only by a transfer. Regrouping offices never changes it.
    OsmlsBrokerageKey: uuid()
      .notNull()
      .default(NOT_GIVEN)
      .references(() => brokerage.BrokerageKey),

    // Who the listing is seen by, on the seller's instruction. Apart from its status: see src/lib/rules/client-copy.ts.
    OsmlsSeenBy: text().notNull().default("Everyone"),
    // Whether the street address, and the map pin that would give it away, may be shown to clients and the public.
    InternetAddressDisplayYN: boolean().notNull().default(true),

    // The buyer's side of a sale. Null on a listing that has not closed, and on one closed before this was asked.
    OsmlsBuyerRepresentation: text(),
    // An agent of this MLS, and the office they were in when the sale was recorded: it does not follow them if they move.
    BuyerAgentKey: uuid().references(() => member.MemberKey),
    BuyerOfficeKey: uuid().references(() => office.OfficeKey),
    // As they were when the sale was recorded; for an agent outside this MLS, as typed.
    BuyerAgentFullName: text(),
    BuyerOfficeName: text(),

    // Answers to described fields (OsmlsFieldDefinition), by field name. Written only through checkAnswers.
    OsmlsLocalFields: jsonb().notNull().default({}),

    OriginalEntryTimestamp: timestamptz().notNull().defaultNow(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
    StatusChangeTimestamp: timestamptz().notNull().defaultNow(),
    PriceChangeTimestamp: timestamptz(),
  },
  (t) => [
    check(
      "Property_StandardStatus_valid",
      sql.raw(`"StandardStatus" IN (${sqlList(STANDARD_STATUSES)})`),
    ),
    check("Property_PropertyType_valid", sql.raw(`"PropertyType" IN (${sqlList(PROPERTY_TYPES)})`)),
    check("Property_ListPrice_positive", sql`${t.ListPrice} > 0`),
    check("Property_OsmlsSeenBy_valid", sql.raw(`"OsmlsSeenBy" IN (${sqlList(SEEN_BY)})`)),
    check("Property_OsmlsLocalFields_is_an_object", sql`jsonb_typeof(${t.OsmlsLocalFields}) = 'object'`),
    check("Property_rooms_unless_land", sql`${t.PropertyType} = 'Land' OR (${t.BedroomsTotal} IS NOT NULL AND ${t.BathroomsTotalInteger} IS NOT NULL)`),
    check("Property_BedroomsTotal_nonnegative", sql`${t.BedroomsTotal} >= 0`),
    check("Property_BathroomsTotalInteger_nonnegative", sql`${t.BathroomsTotalInteger} >= 0`),
    check(
      "Property_Closed_has_price_and_date",
      sql`${t.StandardStatus} <> 'Closed' OR (${t.ClosePrice} IS NOT NULL AND ${t.CloseDate} IS NOT NULL)`,
    ),
    check("Property_OsmlsBuyerRepresentation_valid", sql.raw(`"OsmlsBuyerRepresentation" IN (${sqlList(BUYER_REPRESENTATIONS)})`)),
    check(
      "Property_buyer_side_fits_its_representation",
      sql`CASE ${t.OsmlsBuyerRepresentation}
        WHEN 'Agent of this MLS' THEN ${t.BuyerAgentKey} IS NOT NULL AND ${t.BuyerOfficeKey} IS NOT NULL AND ${t.BuyerAgentFullName} IS NOT NULL AND ${t.BuyerOfficeName} IS NOT NULL
        WHEN 'Agent outside this MLS' THEN ${t.BuyerAgentKey} IS NULL AND ${t.BuyerOfficeKey} IS NULL AND ${t.BuyerAgentFullName} IS NOT NULL AND ${t.BuyerOfficeName} IS NOT NULL
        ELSE ${t.BuyerAgentKey} IS NULL AND ${t.BuyerOfficeKey} IS NULL AND ${t.BuyerAgentFullName} IS NULL AND ${t.BuyerOfficeName} IS NULL
      END`,
    ),
    check("Property_Latitude_range", sql`${t.Latitude} BETWEEN -90 AND 90`),
    check("Property_Longitude_range", sql`${t.Longitude} BETWEEN -180 AND 180`),
    check(
      "Property_location_both_or_neither",
      sql`(${t.Latitude} IS NULL) = (${t.Longitude} IS NULL)`,
    ),
    index("Property_location_idx").on(t.Latitude, t.Longitude),
    index("Property_ParcelNumber_idx").on(t.ParcelNumber),
    // For finding a property's earlier listings (market-time.ts), which asks in exactly these words.
    index("Property_parcel_match_idx").on(parcelForMatching(sql`${t.ParcelNumber}`)),
    index("Property_address_match_idx").on(addressPartForMatching(sql`${t.PostalCode}`), addressPartForMatching(sql`${t.StreetNumber}`)),
    index("Property_CloseDate_idx").on(t.CloseDate),
    index("Property_StandardStatus_idx").on(t.StandardStatus),
    index("Property_City_idx").on(t.City),
    index("Property_PostalCode_idx").on(t.PostalCode),
    index("Property_ListPrice_idx").on(t.ListPrice),
    index("Property_ListAgentKey_idx").on(t.ListAgentKey),
  ],
);

export const media = pgTable(
  "Media",
  {
    MediaKey: uuid().primaryKey().defaultRandom(),
    ResourceName: text().notNull().default("Property"),
    ResourceRecordKey: uuid()
      .notNull()
      .references(() => property.ListingKey),
    MediaCategory: text().notNull().default("Photo"),
    // MIME type, for example image/jpeg.
    MediaType: text().notNull(),
    Order: integer().notNull(),
    // For a document, the name people see.
    ShortDescription: text(),
    // Who may see a document. Photos have none: every active member sees them.
    Permission: text(),
    // File name inside MEDIA_DIR (photos) or its documents folder.
    OsmlsStoragePath: text().notNull(),
    OsmlsFileSize: integer(),
    // SHA-256 of the stored file, as hexadecimal.
    OsmlsFileHash: text(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    check("Media_MediaCategory_valid", sql.raw(`"MediaCategory" IN (${sqlList(MEDIA_CATEGORIES)})`)),
    check("Media_Permission_valid", sql.raw(`"Permission" IN (${sqlList(DOCUMENT_PERMISSIONS)})`)),
    // A document always has a permission and a name; nothing is visible by omission.
    // Each column is tested for NULL by name: a CHECK passes when its result is unknown.
    check(
      "Media_document_is_complete",
      sql`${t.MediaCategory} <> 'Document' OR (${t.Permission} IS NOT NULL AND ${t.ShortDescription} IS NOT NULL AND length(trim(${t.ShortDescription})) > 0 AND ${t.OsmlsFileHash} IS NOT NULL AND ${t.OsmlsFileSize} IS NOT NULL)`,
    ),
    index("Media_ResourceRecordKey_idx").on(t.ResourceRecordKey),
  ],
);

/*
 * A listing an agent has begun and not published (src/lib/drafts.ts). Kept out
 * of Property so that nothing that reads listings can find one. Only the member
 * who started it may see it.
 */
export const listingDraft = pgTable(
  "OsmlsListingDraft",
  {
    // Chosen by the page that starts the draft, so that a first save sent twice starts one draft.
    DraftKey: uuid().primaryKey(),
    MemberKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    // What was typed, by field name, right or wrong. What was never answered is not here.
    Answers: jsonb().$type<Record<string, string>>().notNull().default({}),
    // Goes up by one with every change, photos included.
    Revision: integer().notNull().default(1),
    // The listing it was published as. The row is then only that: its answers and photos are the listing's, and it
    // is what keeps a draft from being published twice.
    ListingKey: uuid()
      .unique()
      .references(() => property.ListingKey),
    OriginalEntryTimestamp: timestamptz().notNull().defaultNow(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    check("OsmlsListingDraft_Answers_is_an_object", sql`jsonb_typeof(${t.Answers}) = 'object'`),
    index("OsmlsListingDraft_MemberKey_idx").on(t.MemberKey, t.ModificationTimestamp),
  ],
);

/** A draft's photos. The files are kept with listing photos, and src/lib/backup.ts counts both as in use. */
export const draftPhoto = pgTable(
  "OsmlsDraftPhoto",
  {
    PhotoKey: uuid().primaryKey(),
    DraftKey: uuid()
      .notNull()
      .references(() => listingDraft.DraftKey, { onDelete: "cascade" }),
    MediaType: text().notNull(),
    Order: integer().notNull(),
    OsmlsStoragePath: text().notNull(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [index("OsmlsDraftPhoto_DraftKey_idx").on(t.DraftKey)],
);

/*
 * One row per changed field. Rows are written in the same transaction as the
 * change they describe and can never be updated or deleted (see the trigger in
 * the migrations folder).
 */
export const historyTransactional = pgTable(
  "HistoryTransactional",
  {
    HistoryTransactionalKey: uuid().primaryKey().defaultRandom(),
    ResourceName: text().notNull().default("Property"),
    ResourceRecordKey: uuid().notNull(),
    ResourceRecordID: text().notNull(),
    ClassName: text().notNull(),
    FieldName: text().notNull(),
    PreviousValue: text(),
    NewValue: text(),
    ChangeType: text(),
    // Who made the change. Both are null where OSMLS made it by itself (OsmlsChangedBySystem).
    ChangedByMemberKey: uuid().references(() => member.MemberKey),
    ChangedByMemberID: text(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
    // The order rows were committed in: a trigger hands the numbers out one
    // transaction at a time (migration 0008). Settles the order of changes that
    // share a timestamp, which the market-time calculation depends on, and lets
    // "everything up to number N" be a safe checkpoint for saved-search activity.
    OsmlsSequence: bigserial({ mode: "number" }).notNull(),
    // True when MLS staff, rather than the listing agent, made the change.
    OsmlsStaffCorrection: boolean().notNull().default(false),
    OsmlsCorrectionReason: text(),
    // The position a member made the change by, where it was not as the listing's own agent or as MLS staff:
    // "Responsible Broker", "Manager" or "Administrator". Kept as it was then, whatever they hold since.
    OsmlsCapacity: text(),
    // Where the change was made by an assistant: the agent whose listing it is, for whom they acted. OsmlsCapacity is then "Assistant".
    OsmlsOnBehalfOfMemberKey: uuid().references(() => member.MemberKey),
    OsmlsOnBehalfOfMemberID: text(),
    // For a listing transferred to another brokerage: on whose word, as MLS staff wrote it. OSMLS does not decide whose is enough.
    OsmlsAuthorizedBy: text(),
    // True when OSMLS made the change by itself, by a rule, with no person acting. It is never given a member's name:
    // a made-up account could be suspended or edited, and would make an automatic change look like someone's decision.
    OsmlsChangedBySystem: boolean().notNull().default(false),
    // The rule applied, in words, as it stood when it was applied: "Listing agreement ended 2027-03-31".
    OsmlsRule: text(),
    // The version of the settings the rule was read from, where it came from settings.
    OsmlsRuleVersion: integer(),
  },
  (t) => [
    check(
      "HistoryTransactional_made_by_a_member_or_by_a_rule",
      sql`CASE WHEN ${t.OsmlsChangedBySystem}
        THEN ${t.ChangedByMemberKey} IS NULL AND ${t.ChangedByMemberID} IS NULL AND ${t.OsmlsRule} IS NOT NULL AND length(trim(${t.OsmlsRule})) > 0 AND NOT ${t.OsmlsStaffCorrection}
        ELSE ${t.ChangedByMemberKey} IS NOT NULL AND ${t.ChangedByMemberID} IS NOT NULL AND ${t.OsmlsRule} IS NULL AND ${t.OsmlsRuleVersion} IS NULL
      END`,
    ),
    check("HistoryTransactional_OsmlsCapacity_valid", sql`${t.OsmlsCapacity} IS NULL OR (${t.OsmlsCapacity} IN (${sql.raw([...POSITIONS, "Assistant"].map((p) => `'${p}'`).join(", "))}) AND NOT ${t.OsmlsStaffCorrection} AND NOT ${t.OsmlsChangedBySystem})`),
    // An assistant's change always says for whom, and nobody else's does.
    check(
      "HistoryTransactional_assistant_acts_for_someone",
      sql`(${t.OsmlsCapacity} IS NOT DISTINCT FROM 'Assistant') = (${t.OsmlsOnBehalfOfMemberKey} IS NOT NULL) AND (${t.OsmlsOnBehalfOfMemberKey} IS NULL) = (${t.OsmlsOnBehalfOfMemberID} IS NULL)`,
    ),
    check(
      "HistoryTransactional_correction_has_reason",
      sql`NOT ${t.OsmlsStaffCorrection} OR length(trim(${t.OsmlsCorrectionReason})) > 0`,
    ),
    index("HistoryTransactional_record_idx").on(t.ResourceRecordKey, t.ModificationTimestamp),
    index("HistoryTransactional_sequence_idx").on(t.OsmlsSequence),
  ],
);

/*
 * Saved work: a member's own saved searches and collections of listings.
 * Private to the member who made them; see canUseSavedSearch and
 * canUseCollection in src/lib/access.ts. Neither holds a copy of any listing.
 */

// Named after the Data Dictionary's SavedSearch resource. The criteria are kept in
// OSMLS's own form, not as a $filter or DMQL2 query, so SearchQuery is not used.
export const savedSearch = pgTable(
  "SavedSearch",
  {
    SavedSearchKey: uuid().primaryKey().defaultRandom(),
    MemberKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    SavedSearchName: text().notNull(),
    ResourceName: text().notNull().default("Property"),
    // The criteria, as src/lib/search-criteria.ts defines them.
    OsmlsCriteria: jsonb().notNull(),
    SearchQueryHumanReadable: text().notNull(),
    // The activity checkpoint: history up to and including this sequence number
    // is behind the member. Set when the search is saved, when its criteria
    // change, and when the member marks activity as seen. See src/lib/activity.ts.
    OsmlsActivitySeenThrough: bigint({ mode: "number" }).notNull().default(0),
    // When that checkpoint was last set.
    OsmlsActivitySeenAt: timestamptz().notNull().defaultNow(),
    // Scheduled email alerts to the owner. See src/lib/alerts.ts.
    // Null means off.
    OsmlsAlertFrequency: text(),
    // The email checkpoint, separate from the one above: history up to here has
    // been emailed, or was behind the member when alerts were switched on.
    OsmlsAlertSentThrough: bigint({ mode: "number" }).notNull().default(0),
    // When the last alert was accepted, or when alerts were switched on or the
    // criteria changed. The next alert is not due until one period after this.
    OsmlsAlertLastSentAt: timestamptz(),
    // Sends started for the pending activity whose outcome is not known.
    OsmlsAlertAttempts: integer().notNull().default(0),
    // Sends in a row that the mail server definitely did not take.
    OsmlsAlertFailures: integer().notNull().default(0),
    // Why sending has stopped until the member resumes it, if it has.
    OsmlsAlertPaused: text(),
    // Goes up whenever the member changes the alert or the criteria, so a send
    // that began before the change cannot write over what the change set.
    OsmlsAlertGeneration: integer().notNull().default(0),
    OriginalEntryTimestamp: timestamptz().notNull().defaultNow(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    check("SavedSearch_alert_frequency_valid", sql`${t.OsmlsAlertFrequency} IS NULL OR ${t.OsmlsAlertFrequency} IN ('daily', 'weekly')`),
    check("SavedSearch_alert_paused_valid", sql`${t.OsmlsAlertPaused} IS NULL OR ${t.OsmlsAlertPaused} IN ('failed', 'uncertain')`),
    check("SavedSearch_name_not_blank", sql`${t.SavedSearchName} IS NOT NULL AND length(trim(${t.SavedSearchName})) > 0`),
    // A member cannot have two with the same name, whatever the capitalisation.
    uniqueIndex("SavedSearch_member_name_unique").on(t.MemberKey, sql`lower(${t.SavedSearchName})`),
  ],
);

export const collection = pgTable(
  "OsmlsCollection",
  {
    CollectionKey: uuid().primaryKey().defaultRandom(),
    MemberKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    CollectionName: text().notNull(),
    OriginalEntryTimestamp: timestamptz().notNull().defaultNow(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    check("OsmlsCollection_name_not_blank", sql`${t.CollectionName} IS NOT NULL AND length(trim(${t.CollectionName})) > 0`),
    uniqueIndex("OsmlsCollection_member_name_unique").on(t.MemberKey, sql`lower(${t.CollectionName})`),
  ],
);

export const collectionListing = pgTable(
  "OsmlsCollectionListing",
  {
    CollectionKey: uuid()
      .notNull()
      .references(() => collection.CollectionKey, { onDelete: "cascade" }),
    ListingKey: uuid()
      .notNull()
      .references(() => property.ListingKey),
    AddedTimestamp: timestamptz().notNull().defaultNow(),
    // Order of adding, for listings added in the same instant.
    AddedSequence: bigserial({ mode: "number" }).notNull(),
  },
  // A listing is in a collection once or not at all.
  (t) => [primaryKey({ columns: [t.CollectionKey, t.ListingKey] })],
);

/*
 * A link a member gives a client. It holds no listing data: the page it opens is
 * built fresh through the client boundary (src/lib/rules/client-copy.ts) each
 * time. Only a hash of the link's secret is kept, so the link itself cannot be
 * read back from the database. See src/lib/shares.ts.
 */
export const share = pgTable(
  "OsmlsShare",
  {
    ShareKey: uuid().primaryKey().defaultRandom(),
    MemberKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    OsmlsTokenHash: text().notNull().unique(),
    // One of these: the listing or the collection the link shows. Neither, once
    // a shared collection has been deleted: the link is over, but its record is
    // kept for a while so that the email still counts towards the daily limit
    // and its recipient can still ask for no more email.
    ListingKey: uuid().references(() => property.ListingKey),
    CollectionKey: uuid().references(() => collection.CollectionKey, { onDelete: "set null" }),
    ExpirationTimestamp: timestamptz().notNull(),
    OsmlsRevokedTimestamp: timestamptz(),
    // Set only when the link was sent by email. The address is deleted when the
    // link is revoked, when it expires, or when the recipient asks for no more
    // email. Its keyed hash stays with the row so that request can still be met.
    OsmlsRecipientEmail: text(),
    OsmlsRecipientHash: text(),
    OsmlsSentTimestamp: timestamptz(),
    OriginalEntryTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    check("OsmlsShare_one_target", sql`num_nonnulls(${t.ListingKey}, ${t.CollectionKey}) <= 1`),
    index("OsmlsShare_member_idx").on(t.MemberKey),
    index("OsmlsShare_recipient_idx").on(t.OsmlsRecipientHash),
  ],
);

// Addresses that asked for no more email, kept only as keyed hashes.
export const mailBlock = pgTable("OsmlsMailBlock", {
  OsmlsAddressHash: text().primaryKey(),
  OriginalEntryTimestamp: timestamptz().notNull().defaultNow(),
});

// ---- Sign-in library tables (Better Auth core schema) ----

export const user = pgTable("user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
  // The sign-in library's own mark that this account has a second step at sign-in.
  twoFactorEnabled: boolean().default(false),
});

/** The sign-in library's table for a second step: the authenticator's secret and the recovery codes, both encrypted. */
export const twoFactor = pgTable("twoFactor", {
  id: text().primaryKey(),
  secret: text().notNull(),
  backupCodes: text().notNull(),
  userId: text()
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  verified: boolean().default(true),
  failedVerificationCount: integer().default(0),
  lockedUntil: timestamp(),
});

// The sign-in library's table for passkeys: face, fingerprint or device PIN sign-in (src/lib/passkeys.ts). It holds
// public keys only: nothing here can be used to sign in, and the private half never leaves the member's device or
// the Apple, Google or Microsoft account that keeps it for them.
export const passkey = pgTable(
  "passkey",
  {
    id: text().primaryKey(),
    name: text(),
    publicKey: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    credentialID: text().notNull(),
    counter: integer().notNull(),
    deviceType: text().notNull(),
    backedUp: boolean().notNull(),
    transports: text(),
    createdAt: timestamp(),
    aaguid: text(),
  },
  (t) => [index("passkey_user").on(t.userId), uniqueIndex("passkey_credential").on(t.credentialID)],
);

export const session = pgTable("session", {
  id: text().primaryKey(),
  expiresAt: timestamp().notNull(),
  token: text().notNull().unique(),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
  ipAddress: text(),
  userAgent: text(),
  userId: text()
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text().primaryKey(),
  accountId: text().notNull(),
  providerId: text().notNull(),
  userId: text()
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text(),
  refreshToken: text(),
  idToken: text(),
  accessTokenExpiresAt: timestamp(),
  refreshTokenExpiresAt: timestamp(),
  scope: text(),
  password: text(),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp().notNull(),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
});

export type Office = typeof office.$inferSelect;
export type Member = typeof member.$inferSelect;
export type Property = typeof property.$inferSelect;
/*
 * A report that something about a listing may be wrong. It changes nothing
 * about the listing. Who raised it is for compliance staff only: what the
 * listing side is given is built without it (src/lib/compliance.ts).
 */
export const flag = pgTable(
  "OsmlsFlag",
  {
    FlagKey: uuid().primaryKey().defaultRandom(),
    ListingKey: uuid()
      .notNull()
      .references(() => property.ListingKey),
    RaisedByMemberKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    Category: text().notNull(),
    Description: text().notNull(),
    State: text().notNull().default("Open"),
    RaisedTimestamp: timestamptz().notNull().defaultNow(),
    // The calendar date it was raised, in the MLS time zone of that moment. The daily limit counts by it.
    RaisedDate: date().notNull(),
    ClosedByMemberKey: uuid().references(() => member.MemberKey),
    ClosedTimestamp: timestamptz(),
    ClosingNote: text(),
  },
  (t) => [
    check("OsmlsFlag_Category_valid", sql.raw(`"Category" IN (${sqlList(FLAG_CATEGORIES)})`)),
    check("OsmlsFlag_State_valid", sql.raw(`"State" IN (${sqlList(FLAG_STATES)})`)),
    check("OsmlsFlag_Description_present", sql`length(trim(${t.Description})) > 0`),
    // Open has no closing details; closed has all of them.
    check(
      "OsmlsFlag_closed_with_details",
      sql`(${t.State} = 'Open') = (${t.ClosedByMemberKey} IS NULL) AND (${t.State} = 'Open') = (${t.ClosedTimestamp} IS NULL) AND (${t.State} = 'Open' OR length(trim(${t.ClosingNote})) > 0)`,
    ),
    // One open flag per member, per listing, per category.
    uniqueIndex("OsmlsFlag_one_open").on(t.RaisedByMemberKey, t.ListingKey, t.Category).where(sql`${t.State} = 'Open'`),
    index("OsmlsFlag_listing").on(t.ListingKey),
    index("OsmlsFlag_raised_by_date").on(t.RaisedByMemberKey, t.RaisedDate),
  ],
);

/*
 * Which earlier listing a listing continues, when compliance staff have said.
 * No row means it is chosen automatically, by parcel and address matching. It
 * is kept apart from the listing so that it goes nowhere the listing goes.
 */
export const relistingLink = pgTable(
  "OsmlsRelistingLink",
  {
    ListingKey: uuid()
      .primaryKey()
      .references(() => property.ListingKey),
    // Null: this listing continues no earlier listing.
    PredecessorKey: uuid().references(() => property.ListingKey),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [check("OsmlsRelistingLink_not_itself", sql`${t.PredecessorKey} IS NULL OR ${t.PredecessorKey} <> ${t.ListingKey}`)],
);

/*
 * An outside system allowed to read the data exchange feed. It is not a member
 * and has no sign-in: it presents a bearer token, of which only a hash is kept.
 */
export const dataConsumer = pgTable(
  "OsmlsDataConsumer",
  {
    ConsumerKey: uuid().primaryKey().defaultRandom(),
    ConsumerName: text().notNull(),
    // Which feed it reads (FEEDS in src/lib/rules/data-exchange.ts). Fixed when the consumer is made.
    Feed: text().notNull().default("full"),
    OsmlsTokenHash: text().notNull().unique(),
    CreatedByMemberKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    OriginalEntryTimestamp: timestamptz().notNull().defaultNow(),
    // Null: the token does not expire by itself.
    ExpirationTimestamp: timestamptz(),
    RevokedTimestamp: timestamptz(),
    RevokedByMemberKey: uuid().references(() => member.MemberKey),
  },
  (t) => [
    check("OsmlsDataConsumer_name_present", sql`length(trim(${t.ConsumerName})) > 0`),
    check("OsmlsDataConsumer_Feed_valid", sql.raw(`"Feed" IN ('full', 'public')`)),
    check("OsmlsDataConsumer_revoked_by_someone", sql`(${t.RevokedTimestamp} IS NULL) = (${t.RevokedByMemberKey} IS NULL)`),
  ],
);

/**
 * The feed's log of changes: one row each time a served record is made,
 * changed, or enters or leaves a feed. A reader follows it in order and
 * fetches each record named; one it can no longer fetch has left its feed.
 * Rows are written by database triggers (src/lib/entity-events.ts), in the
 * transaction that makes the change, so no way of changing a record can miss.
 *
 * A row is numbered only after its transaction has ended, when the log is next
 * read. So numbers are given in one line, and a reader that has read up to a
 * number can never later be passed by a lower one.
 */
export const entityEvent = pgTable(
  "OsmlsEntityEvent",
  {
    // The order rows were written in. Not served.
    OsmlsEventKey: bigserial({ mode: "number" }).primaryKey(),
    // The number a reader follows. Null until given; then it never changes.
    EntityEventSequence: bigint({ mode: "number" }).unique(),
    ResourceName: text().notNull(),
    ResourceRecordKey: text().notNull(),
    // The feeds this row is for: those that carried the record before the change, or carry it after. Never any other,
    // so a reader is not told of a record that was never its to read. Not served.
    OsmlsFeeds: text().array().notNull(),
    OsmlsEventTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [index("OsmlsEntityEvent_unnumbered_idx").on(t.OsmlsEventKey).where(sql`${t.EntityEventSequence} IS NULL`)],
);

/** One row per request a data consumer made: what was asked for, and how many records it was given. */
export const dataRequest = pgTable(
  "OsmlsDataRequest",
  {
    RequestKey: bigserial({ mode: "number" }).primaryKey(),
    ConsumerKey: uuid()
      .notNull()
      .references(() => dataConsumer.ConsumerKey),
    RequestTimestamp: timestamptz().notNull().defaultNow(),
    // The feed that answered, as it was for the consumer at the time.
    Feed: text().notNull().default("full"),
    ResourceName: text().notNull(),
    Query: text().notNull(),
    Status: integer().notNull(),
    RecordCount: integer().notNull(),
  },
  (t) => [index("OsmlsDataRequest_consumer").on(t.ConsumerKey, t.RequestTimestamp)],
);

export type Media = typeof media.$inferSelect;
/**
 * Who holds, or has held, a position in a brokerage (lookups.ts, POSITIONS).
 * A row is never removed and its member never changed: a position is ended by
 * giving the row an end, and given to someone else by a new row. So a brokerage
 * replaces its responsible broker without a listing, a member or a permission
 * being touched, and what the last one did stays recorded as theirs.
 *
 * OfficeKey null is the whole brokerage. Positions are given and ended only
 * through positions.ts, which also writes each to the member's history.
 */
export const position = pgTable(
  "OsmlsPosition",
  {
    PositionKey: uuid().primaryKey().defaultRandom(),
    MemberKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    Position: text().notNull(),
    BrokerageKey: uuid()
      .notNull()
      .references(() => brokerage.BrokerageKey),
    OfficeKey: uuid().references(() => office.OfficeKey),
    StartTimestamp: timestamptz().notNull().defaultNow(),
    EndTimestamp: timestamptz(),
  },
  (t) => [
    check("OsmlsPosition_Position_valid", sql.raw(`"Position" IN (${sqlList(POSITIONS)})`)),
    check("OsmlsPosition_ends_after_it_starts", sql`${t.EndTimestamp} IS NULL OR ${t.EndTimestamp} >= ${t.StartTimestamp}`),
    // One responsible broker at a time for each office, and one for each brokerage as a whole.
    uniqueIndex("OsmlsPosition_one_responsible_broker_an_office").on(t.OfficeKey).where(sql`"Position" = 'Responsible Broker' AND "EndTimestamp" IS NULL AND "OfficeKey" IS NOT NULL`),
    uniqueIndex("OsmlsPosition_one_responsible_broker_a_brokerage").on(t.BrokerageKey).where(sql`"Position" = 'Responsible Broker' AND "EndTimestamp" IS NULL AND "OfficeKey" IS NULL`),
    // Nobody holds the same position twice over for the same office, or for the same brokerage as a whole.
    uniqueIndex("OsmlsPosition_once_each_an_office").on(t.MemberKey, t.Position, t.OfficeKey).where(sql`"EndTimestamp" IS NULL AND "OfficeKey" IS NOT NULL`),
    uniqueIndex("OsmlsPosition_once_each_a_brokerage").on(t.MemberKey, t.Position, t.BrokerageKey).where(sql`"EndTimestamp" IS NULL AND "OfficeKey" IS NULL`),
    index("OsmlsPosition_member_idx").on(t.MemberKey),
  ],
);

/**
 * The date a listing's agreement ends. Kept apart from the listing on purpose:
 * it is confidential, for the listing agent and MLS staff only, and a great many
 * places read whole listings. Nothing that reads a listing can hand it on by
 * accident, because it is not there. Read it through expirationFor (listings.ts).
 * A listing entered before this was asked has no row, and never expires by itself.
 */
export const listingAgreement = pgTable("OsmlsListingAgreement", {
  ListingKey: uuid()
    .primaryKey()
    .references(() => property.ListingKey),
  ExpirationDate: date({ mode: "string" }).notNull(),
  ModificationTimestamp: timestamptz().notNull().defaultNow(),
  // The expiration date the listing agent was last warned about. A later date, after an extension, is warned about afresh.
  OsmlsNoticeSentFor: date({ mode: "string" }),
  // Set when OSMLS expires the listing, and cleared once its agent has been told, or there is no one to tell.
  OsmlsExpiredNoticeOwed: boolean().notNull().default(false),
});

/**
 * When a listing leaves the market because its agreement has ended, as each MLS
 * decides it. Like the market-time settings: a change never alters a stored
 * version, it adds the next, with who made it and why.
 *
 * ExpiresAfterDays names each status that expires, with how many days after
 * the agreement's last day (0 is at the end of that day). A status it does not
 * name never expires by itself. A version applies only to agreements that end
 * after it was saved: see expiration.ts.
 */
export const expirationSettings = pgTable(
  "OsmlsExpirationSettings",
  {
    Version: integer().primaryKey(),
    ExpiresAfterDays: jsonb().$type<Record<string, number>>().notNull(),
    // How many days before the agreement's last day its agent is told. 0 sends no warning.
    NoticeDays: integer().notNull(),
    // Null only for the first version, which the installation makes.
    ChangedByMemberKey: uuid().references(() => member.MemberKey),
    Reason: text(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    check("OsmlsExpirationSettings_ExpiresAfterDays_is_an_object", sql`jsonb_typeof(${t.ExpiresAfterDays}) = 'object'`),
    check("OsmlsExpirationSettings_NoticeDays_range", sql`${t.NoticeDays} BETWEEN 0 AND 60`),
  ],
);

/**
 * An assistant: a member appointed to one agent, who may then do to that
 * agent's own listings what the agent may do as their agent, and nothing more
 * (access.ts, assistsWith). One row for each appointment, kept when it ends.
 * Appointments are made and ended only through assistants.ts, which writes
 * each to both members' histories.
 */
export const assistant = pgTable(
  "OsmlsAssistant",
  {
    AssistantKey: uuid().primaryKey().defaultRandom(),
    // The agent assisted, and the member assisting them.
    AgentKey: uuid().notNull().references(() => member.MemberKey),
    AssistantMemberKey: uuid().notNull().references(() => member.MemberKey),
    // The brokerage both were with when it was made. It counts for nothing once either is not.
    BrokerageKey: uuid().notNull().references(() => brokerage.BrokerageKey),
    // Requested: named by the agent, awaiting approval, and counting for nothing. Active. Ended: was active. Declined: never was.
    Status: text().notNull(),
    RequestedTimestamp: timestamptz().notNull().defaultNow(),
    StartTimestamp: timestamptz(),
    EndTimestamp: timestamptz(),
  },
  (t) => [
    check("OsmlsAssistant_Status_valid", sql`${t.Status} IN ('Requested', 'Active', 'Ended', 'Declined')`),
    check("OsmlsAssistant_not_oneself", sql`${t.AgentKey} <> ${t.AssistantMemberKey}`),
    check("OsmlsAssistant_dates_match_status", sql`(${t.Status} IN ('Ended', 'Declined')) = (${t.EndTimestamp} IS NOT NULL) AND (${t.Status} IN ('Active', 'Ended')) = (${t.StartTimestamp} IS NOT NULL)`),
    uniqueIndex("OsmlsAssistant_one_open_each").on(t.AgentKey, t.AssistantMemberKey).where(sql`${t.Status} IN ('Requested', 'Active')`),
    index("OsmlsAssistant_assistant_idx").on(t.AssistantMemberKey),
  ],
);

/** How an assistant is appointed at this MLS: by the agent alone, by the agent with a broker's approval, or by MLS staff. Kept like the other rules: a version for each change. */
export const assistantSettings = pgTable(
  "OsmlsAssistantSettings",
  {
    Version: integer().primaryKey(),
    AppointedBy: text().notNull(),
    ChangedByMemberKey: uuid().references(() => member.MemberKey),
    Reason: text(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [check("OsmlsAssistantSettings_AppointedBy_valid", sql`${t.AppointedBy} IN ('Agent', 'Broker', 'Staff')`)],
);

/**
 * Whether this MLS takes listings filed for their brokerage alone, seen by no
 * other member: its policy, kept like the others. A row for each change, never
 * edited. Version 1, as installed, is that it does not.
 */
export const visibilitySettings = pgTable("OsmlsVisibilitySettings", {
  Version: integer().primaryKey(),
  BrokerageOnlyAllowed: boolean().notNull(),
  ChangedByMemberKey: uuid().references(() => member.MemberKey),
  Reason: text(),
  ModificationTimestamp: timestamptz().notNull().defaultNow(),
});

/**
 * Whether listing remarks are read for wording about who should live in a home
 * (fair-housing.ts): this MLS's choice, kept like its other settings. A row for
 * each change, never edited. Version 1, as installed, is that they are, by the
 * built-in rules.
 *
 * AiReading is the MLS's choice to have an AI provider of its own read them
 * instead (fair-housing-ai.ts), and AiMonthlyLimit how many such checks it
 * allows in a month. Neither does anything without a provider key in the
 * server's environment.
 */
export const fairHousingSettings = pgTable("OsmlsFairHousingSettings", {
  Version: integer().primaryKey(),
  RemindersOn: boolean().notNull(),
  AiReading: boolean().notNull().default(false),
  AiMonthlyLimit: integer().notNull().default(10000),
  ChangedByMemberKey: uuid().references(() => member.MemberKey),
  Reason: text(),
  ModificationTimestamp: timestamptz().notNull().defaultNow(),
});

/**
 * How much the AI provider was asked in each month of the MLS's own calendar
 * ("2026-12"): the count the monthly limit is held against, and what staff are
 * shown. Numbers only. No remarks, no answer and no member is kept.
 */
export const aiUsage = pgTable("OsmlsAiUsage", {
  Month: text().primaryKey(),
  Checks: integer().notNull().default(0),
  /** Checks the provider did not answer usefully, for which the built-in rules answered. */
  Unanswered: integer().notNull().default(0),
  /** Times the built-in rules answered because the month's limit had been reached. */
  OverLimit: integer().notNull().default(0),
  InputTokens: bigint({ mode: "number" }).notNull().default(0),
  OutputTokens: bigint({ mode: "number" }).notNull().default(0),
});

/**
 * Who must have a second step at sign-in: this MLS's policy, kept like the others. A row for
 * each change, never edited. Version 1, as installed, asks it of nobody.
 */
export const signInSettings = pgTable("OsmlsSignInSettings", {
  Version: integer().primaryKey(),
  SecondStepRequiredFor: text().notNull(),
  // Whether a member may have a device of their own trusted, so that it is not asked for a code at every sign-in.
  TrustedDevicesAllowed: boolean().notNull().default(true),
  ChangedByMemberKey: uuid().references(() => member.MemberKey),
  Reason: text(),
  ModificationTimestamp: timestamptz().notNull().defaultNow(),
});

/**
 * Who may make each change of a listing's status: this MLS's policy, kept like
 * the expiry rules. A row for each change staff make, never edited, so that
 * what the rule was on any day can be read back. Version 1 is what OSMLS did
 * before this was a setting (rules/status.ts, STATUS_TRANSITIONS).
 */
export const statusChangeSettings = pgTable(
  "OsmlsStatusChangeSettings",
  {
    Version: integer().primaryKey(),
    // For a status a listing is in, and one it might go to: "Agent" or "Office". A change not named is for MLS staff.
    Rules: jsonb().$type<Record<string, Record<string, string>>>().notNull(),
    // Null only for the first version, which the installation makes.
    ChangedByMemberKey: uuid().references(() => member.MemberKey),
    Reason: text(),
    ModificationTimestamp: timestamptz().notNull().defaultNow(),
  },
  (t) => [check("OsmlsStatusChangeSettings_Rules_is_an_object", sql`jsonb_typeof(${t.Rules}) = 'object'`)],
);

export type HistoryRow = typeof historyTransactional.$inferSelect;
export type SavedSearch = typeof savedSearch.$inferSelect;
export type Collection = typeof collection.$inferSelect;
export type Share = typeof share.$inferSelect;
export type MarketTimeSettingsRow = typeof marketTimeSettings.$inferSelect;
export type Flag = typeof flag.$inferSelect;
export type DataConsumer = typeof dataConsumer.$inferSelect;

/** One row per file a member exported: who, what kind, from which search, and how many listings. */
export const exportLog = pgTable(
  "OsmlsExport",
  {
    ExportKey: bigserial({ mode: "number" }).primaryKey(),
    MemberKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    ExportTimestamp: timestamptz().notNull().defaultNow(),
    Kind: text().notNull(),
    // The search the listings came from, as its criteria.
    Criteria: jsonb().notNull(),
    ListingCount: integer().notNull(),
    // Left out of a client export because of their status.
    OmittedForStatus: integer().notNull(),
    // Whether the search found more listings than it reads, so that some were never considered.
    SearchCutOff: boolean().notNull(),
  },
  (t) => [check("OsmlsExport_Kind_valid", sql.raw(`"Kind" IN ('agent', 'client')`)), index("OsmlsExport_member").on(t.MemberKey, t.ExportTimestamp)],
);

/*
 * A file of new listings that staff uploaded. It is a preview until it is
 * committed, and creates no listing until then. The record of the import is
 * kept; the contents of its rows are not, once it is committed or expires.
 */
export const listingImport = pgTable(
  "OsmlsImport",
  {
    ImportKey: uuid().primaryKey().defaultRandom(),
    // The source system as staff typed it, and as it is compared: trimmed, single-spaced, lower case.
    SourceName: text().notNull(),
    Source: text().notNull(),
    FileName: text().notNull(),
    FileHash: text().notNull(),
    State: text().notNull().default("Previewed"),
    CreatedByMemberKey: uuid()
      .notNull()
      .references(() => member.MemberKey),
    OriginalEntryTimestamp: timestamptz().notNull().defaultNow(),
    CommittedByMemberKey: uuid().references(() => member.MemberKey),
    CommittedTimestamp: timestamptz(),
  },
  (t) => [
    check("OsmlsImport_State_valid", sql.raw(`"State" IN ('Previewed', 'Committed')`)),
    check("OsmlsImport_committed_by_someone", sql`(${t.State} = 'Committed') = (${t.CommittedByMemberKey} IS NOT NULL) AND (${t.State} = 'Committed') = (${t.CommittedTimestamp} IS NOT NULL)`),
  ],
);

export const listingImportRow = pgTable(
  "OsmlsImportRow",
  {
    ImportKey: uuid()
      .notNull()
      .references(() => listingImport.ImportKey, { onDelete: "cascade" }),
    // The row's place in the file, counting the first row after the header as 1.
    RowNumber: integer().notNull(),
    Source: text().notNull(),
    SourceListingId: text().notNull(),
    // Accepted: a commit would create it. Refused: it is not valid. Duplicate: left out as a possible duplicate.
    Outcome: text().notNull(),
    Reasons: jsonb().$type<string[]>().notNull(),
    // What the row held, kept only while the import is a preview.
    Content: jsonb().$type<Record<string, string>>(),
    // Why the row could not be read as the header describes, if it could not. It is part of what the
    // file said, kept with the row so that judging the row again can never lose it.
    StructuralError: text(),
    // The listing a commit created from this row.
    ListingKey: uuid().references(() => property.ListingKey),
  },
  (t) => [
    primaryKey({ columns: [t.ImportKey, t.RowNumber] }),
    check("OsmlsImportRow_Outcome_valid", sql.raw(`"Outcome" IN ('Accepted', 'Refused', 'Duplicate')`)),
    // A listing from a source is imported once, whatever a check may have missed.
    uniqueIndex("OsmlsImportRow_source_once").on(t.Source, t.SourceListingId).where(sql`${t.ListingKey} IS NOT NULL`),
  ],
);
export type ListingImport = typeof listingImport.$inferSelect;
export type ListingImportRow = typeof listingImportRow.$inferSelect;


/*
 * One run of the scheduled command or of a backup: when, and how it ended.
 * A run that found another already running did nothing and is recorded as
 * Skipped; it is not a completed run.
 */
export type RunTask = { name: string; outcome: "Succeeded" | "Failed"; detail: string };
export const jobRun = pgTable(
  "OsmlsJobRun",
  {
    RunKey: bigserial({ mode: "number" }).primaryKey(),
    Job: text().notNull(),
    StartedAt: timestamptz().notNull(),
    FinishedAt: timestamptz().notNull(),
    Outcome: text().notNull(),
    // What each part of the run did. Counts and reasons only: no member, address or listing.
    Tasks: jsonb().$type<RunTask[]>().notNull(),
  },
  (t) => [
    check("OsmlsJobRun_Job_valid", sql.raw(`"Job" IN ('scheduled', 'backup', 'copy')`)),
    check("OsmlsJobRun_Outcome_valid", sql.raw(`"Outcome" IN ('Succeeded', 'Failed', 'Skipped')`)),
    index("OsmlsJobRun_latest").on(t.Job, t.FinishedAt),
  ],
);

/*
 * Something wrong with the installation that has been noticed: from when,
 * when it was last reported by email, and when it stopped being so.
 */
export const operatingCondition = pgTable(
  "OsmlsCondition",
  {
    ConditionKey: bigserial({ mode: "number" }).primaryKey(),
    Condition: text().notNull(),
    Detail: text().notNull(),
    BeganAt: timestamptz().notNull(),
    // Null until an email about it has been accepted by the mail server.
    LastReportedAt: timestamptz(),
    ClearedAt: timestamptz(),
    // Null until the email saying it cleared has been accepted, or it was settled that none is owed.
    ClearSettledAt: timestamptz(),
  },
  (t) => [
    // A condition is open once at a time, whatever two runs at once may try.
    uniqueIndex("OsmlsCondition_open_once").on(t.Condition).where(sql`${t.ClearedAt} IS NULL`),
  ],
);
export type JobRun = typeof jobRun.$inferSelect;
export type OperatingCondition = typeof operatingCondition.$inferSelect;

/*
 * A sign-in attempt that did not succeed, kept only to limit guessing at a
 * password: which email address was tried, and when. No password is kept. Rows
 * are deleted when that address signs in; otherwise, once a day old, the next
 * time anyone tries to sign in.
 */
/**
 * What an account must do before it can be used, kept apart from the member's
 * record so that changing it is not a change to the member (it is no business
 * of a feed's reader). No row means nothing is asked.
 */
export const accountSecurity = pgTable("OsmlsAccountSecurity", {
  UserId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  // The password last typed at sign-in no longer meets the rules: a new one must be chosen before anything else.
  PasswordChangeRequired: boolean().notNull().default(false),
  // Staff locked the account down, believing it to be in someone else's hands. While this stands the member cannot
  // ask for a password link themself: the mailbox it would go to may be in the same hands. It ends when a link
  // sent by staff, who have satisfied themselves of who they are dealing with, is used.
  LockedDown: boolean().notNull().default(false),
  // The one link that may end the lock-down: the last that staff sent while it stood, by the same hash the link is
  // kept under. A link from before the lock-down, used late, matches nothing here and ends nothing.
  RecoveryLink: text(),
  // Staff reset this account's second step. Until a new one is set up, its password alone signs in nowhere: only
  // together with the one-time link below, kept by its hash, and only as far as setting one up.
  SecondStepSetupPending: boolean().notNull().default(false),
  SecondStepSetupLink: text(),
  SecondStepSetupLinkExpires: timestamptz(),
  // When this account last gave a code at sign-in, from its authenticator or a recovery code, or proved a new
  // authenticator. A trusted device goes without a code only for so many days after this, however often it signs in.
  SecondStepProvedAt: timestamptz(),
  ModificationTimestamp: timestamptz().notNull().defaultNow(),
});

/**
 * What has happened to an account: each sign-in and refusal, and each change to how it is
 * protected. Kept so that staff can say when an account signed in and from where, and so
 * that a member can spot a sign-in that was not theirs. A row is never changed, and can be
 * removed only once it is older than it is kept for (a migration's trigger holds both).
 */
export const accountEvent = pgTable(
  "OsmlsAccountEvent",
  {
    EventKey: bigserial({ mode: "number" }).primaryKey(),
    UserId: text()
      .notNull()
      .references(() => user.id),
    Kind: text().notNull(),
    At: timestamptz().notNull().defaultNow(),
    // As whatever stands in front of the installation reported them. Personal information: kept only as long as the row.
    IpAddress: text(),
    UserAgent: text(),
    // The staff member who did it, where it was done to the account and not by its owner.
    ByMemberKey: uuid().references(() => member.MemberKey),
  },
  (t) => [index("OsmlsAccountEvent_user").on(t.UserId, t.At), index("OsmlsAccountEvent_age").on(t.At)],
);

export const signInAttempt = pgTable(
  "OsmlsSignInAttempt",
  {
    AttemptKey: bigserial({ mode: "number" }).primaryKey(),
    // As typed, trimmed and in lower case. It need not belong to an account.
    Email: text().notNull(),
    AttemptedAt: timestamptz().notNull(),
  },
  (t) => [index("OsmlsSignInAttempt_email").on(t.Email, t.AttemptedAt), index("OsmlsSignInAttempt_age").on(t.AttemptedAt)],
);
