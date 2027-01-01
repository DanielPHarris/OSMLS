/*
 * The full export: what leaves with an MLS that stops using OSMLS (scripts/export-all.ts).
 *
 * Every table and every column of the database is named here, either as exported or as left
 * out with the reason. Nothing is worked out from the database, so a table or column added
 * later is neither exported nor left out until someone decides which, here: a test fails
 * until they do (tests/full-export.integration.test.ts), and the export itself refuses to
 * run against a database it has not been told about.
 *
 * What is left out is what opens this installation and is of no use anywhere else: passwords,
 * two-step secrets, sign-in keys, open sessions, and the hashes of keys and one-time links.
 * Everything an MLS put in is exported: members and offices, listings in every status, their
 * history, photos and documents, drafts, saved work, settings, and the record of what was
 * done to each account.
 */

/** A table that is exported: its columns in the order they are written, and any left out, each with the reason. */
export type ExportedTable = { columns: readonly string[]; leftOut?: Readonly<Record<string, string>> };
/** A table that is left out altogether, with the reason. Its columns are named all the same, so that one added to it later is noticed and decided on. */
export type LeftOutTable = { leftOut: string; columnsLeftOut: readonly string[] };

export const isExported = (entry: ExportedTable | LeftOutTable): entry is ExportedTable => "columns" in entry;

export const FULL_EXPORT: Readonly<Record<string, ExportedTable | LeftOutTable>> = {
  "drizzle.__drizzle_migrations": {
    leftOut: "The record of which changes to the database's structure this installation has applied. The export's manifest lists them.",
    columnsLeftOut: [
      "id", "hash", "created_at",
    ],
  },
  "public.HistoryTransactional": {
    columns: [
      "HistoryTransactionalKey", "ResourceName", "ResourceRecordKey", "ResourceRecordID", "ClassName", "FieldName",
      "PreviousValue", "NewValue", "ChangeType", "ChangedByMemberKey", "ChangedByMemberID", "ModificationTimestamp",
      "OsmlsStaffCorrection", "OsmlsCorrectionReason", "OsmlsSequence", "OsmlsChangedBySystem", "OsmlsRule", "OsmlsRuleVersion",
      "OsmlsCapacity", "OsmlsAuthorizedBy", "OsmlsOnBehalfOfMemberKey", "OsmlsOnBehalfOfMemberID",
    ],
  },
  "public.Media": {
    columns: [
      "MediaKey", "ResourceName", "ResourceRecordKey", "MediaCategory", "MediaType", "Order", "ShortDescription",
      "OsmlsStoragePath", "ModificationTimestamp", "Permission", "OsmlsFileSize", "OsmlsFileHash",
    ],
  },
  "public.Member": {
    columns: [
      "MemberKey", "MemberMlsId", "MemberFirstName", "MemberLastName", "MemberFullName", "MemberEmail", "MemberDirectPhone",
      "MemberStatus", "OfficeKey", "OsmlsRole", "OsmlsUserId", "ModificationTimestamp", "OsmlsCapabilities",
    ],
  },
  "public.Office": {
    columns: [
      "OfficeKey", "OfficeMlsId", "OfficeName", "MainOfficeKey", "OfficeStatus", "OfficePhone", "OfficeCity",
      "OfficeStateOrProvince", "ModificationTimestamp", "OsmlsBrokerageKey",
    ],
  },
  "public.OsmlsAccountEvent": {
    columns: [
      "EventKey", "UserId", "Kind", "At", "IpAddress", "UserAgent", "ByMemberKey",
    ],
  },
  "public.OsmlsAccountSecurity": {
    columns: [
      "UserId", "PasswordChangeRequired", "ModificationTimestamp", "LockedDown", "SecondStepSetupPending",
      "SecondStepSetupLinkExpires", "SecondStepProvedAt",
    ],
    leftOut: {
      RecoveryLink: "The hash of a one-time link not yet used.",
      SecondStepSetupLink: "The hash of a one-time link not yet used.",
    },
  },
  "public.OsmlsAiUsage": {
    columns: [
      "Month", "Checks", "Unanswered", "OverLimit", "InputTokens", "OutputTokens",
    ],
  },
  "public.OsmlsAssistant": {
    columns: [
      "AssistantKey", "AgentKey", "AssistantMemberKey", "BrokerageKey", "Status", "RequestedTimestamp", "StartTimestamp",
      "EndTimestamp",
    ],
  },
  "public.OsmlsAssistantSettings": {
    columns: [
      "Version", "AppointedBy", "ChangedByMemberKey", "Reason", "ModificationTimestamp",
    ],
  },
  "public.OsmlsBrokerage": {
    columns: [
      "BrokerageKey", "BrokerageName", "OriginalEntryTimestamp", "ModificationTimestamp",
    ],
  },
  "public.OsmlsCollection": {
    columns: [
      "CollectionKey", "MemberKey", "CollectionName", "OriginalEntryTimestamp", "ModificationTimestamp",
    ],
  },
  "public.OsmlsCollectionListing": {
    columns: [
      "CollectionKey", "ListingKey", "AddedTimestamp", "AddedSequence",
    ],
  },
  "public.OsmlsCondition": {
    columns: [
      "ConditionKey", "Condition", "Detail", "BeganAt", "LastReportedAt", "ClearedAt", "ClearSettledAt",
    ],
  },
  "public.OsmlsDataConsumer": {
    columns: [
      "ConsumerKey", "ConsumerName", "CreatedByMemberKey", "OriginalEntryTimestamp", "ExpirationTimestamp", "RevokedTimestamp",
      "RevokedByMemberKey", "Feed",
    ],
    leftOut: {
      OsmlsTokenHash: "The hash of the feed reader's key.",
    },
  },
  "public.OsmlsDataRequest": {
    columns: [
      "RequestKey", "ConsumerKey", "RequestTimestamp", "ResourceName", "Query", "Status", "RecordCount", "Feed",
    ],
  },
  "public.OsmlsDraftPhoto": {
    columns: [
      "PhotoKey", "DraftKey", "MediaType", "Order", "OsmlsStoragePath", "ModificationTimestamp",
    ],
  },
  "public.OsmlsEntityEvent": {
    columns: [
      "OsmlsEventKey", "EntityEventSequence", "ResourceName", "ResourceRecordKey", "OsmlsFeeds", "OsmlsEventTimestamp",
    ],
  },
  "public.OsmlsExpirationSettings": {
    columns: [
      "Version", "ExpiresAfterDays", "NoticeDays", "ChangedByMemberKey", "Reason", "ModificationTimestamp",
    ],
  },
  "public.OsmlsExport": {
    columns: [
      "ExportKey", "MemberKey", "ExportTimestamp", "Kind", "Criteria", "ListingCount", "OmittedForStatus", "SearchCutOff",
    ],
  },
  "public.OsmlsFairHousingSettings": {
    columns: [
      "Version", "RemindersOn", "ChangedByMemberKey", "Reason", "ModificationTimestamp", "AiReading", "AiMonthlyLimit",
    ],
  },
  "public.OsmlsFieldDefinition": {
    columns: [
      "FieldName", "DisplayName", "Kind", "Choices", "Increment", "Minimum", "Maximum", "PropertyTypes", "Retired", "Position",
      "ModificationTimestamp", "Searchable", "Section",
    ],
  },
  "public.OsmlsFlag": {
    columns: [
      "FlagKey", "ListingKey", "RaisedByMemberKey", "Category", "Description", "State", "RaisedTimestamp", "RaisedDate",
      "ClosedByMemberKey", "ClosedTimestamp", "ClosingNote",
    ],
  },
  "public.OsmlsImport": {
    columns: [
      "ImportKey", "SourceName", "Source", "FileName", "FileHash", "State", "CreatedByMemberKey", "OriginalEntryTimestamp",
      "CommittedByMemberKey", "CommittedTimestamp",
    ],
  },
  "public.OsmlsImportRow": {
    columns: [
      "ImportKey", "RowNumber", "Source", "SourceListingId", "Outcome", "Reasons", "Content", "StructuralError", "ListingKey",
    ],
  },
  "public.OsmlsJobRun": {
    columns: [
      "RunKey", "Job", "StartedAt", "FinishedAt", "Outcome", "Tasks",
    ],
  },
  "public.OsmlsListingAgreement": {
    columns: [
      "ListingKey", "ExpirationDate", "ModificationTimestamp", "OsmlsNoticeSentFor", "OsmlsExpiredNoticeOwed",
    ],
  },
  "public.OsmlsListingDraft": {
    columns: [
      "DraftKey", "MemberKey", "Answers", "Revision", "OriginalEntryTimestamp", "ModificationTimestamp", "ListingKey",
    ],
  },
  "public.OsmlsMailBlock": {
    columns: [
      "OsmlsAddressHash", "OriginalEntryTimestamp",
    ],
  },
  "public.OsmlsMarketTimeSettings": {
    columns: [
      "Version", "AccumulatingStatuses", "RelistingGapDays", "BrokerageChangeResets", "AddressFallback", "GapEndpoint",
      "TimeZone", "ChangedByMemberKey", "Reason", "ModificationTimestamp",
    ],
  },
  "public.OsmlsPosition": {
    columns: [
      "PositionKey", "MemberKey", "Position", "BrokerageKey", "OfficeKey", "StartTimestamp", "EndTimestamp",
    ],
  },
  "public.OsmlsRelistingLink": {
    columns: [
      "ListingKey", "PredecessorKey", "ModificationTimestamp",
    ],
  },
  "public.OsmlsShare": {
    columns: [
      "ShareKey", "MemberKey", "ListingKey", "CollectionKey", "ExpirationTimestamp", "OsmlsRevokedTimestamp",
      "OsmlsRecipientEmail", "OsmlsRecipientHash", "OsmlsSentTimestamp", "OriginalEntryTimestamp",
    ],
    leftOut: {
      OsmlsTokenHash: "The hash of the client link's key.",
    },
  },
  "public.OsmlsSignInAttempt": {
    columns: [
      "AttemptKey", "Email", "AttemptedAt",
    ],
  },
  "public.OsmlsSignInSettings": {
    columns: [
      "Version", "SecondStepRequiredFor", "ChangedByMemberKey", "Reason", "ModificationTimestamp", "TrustedDevicesAllowed",
    ],
  },
  "public.OsmlsStatusChangeSettings": {
    columns: [
      "Version", "Rules", "ChangedByMemberKey", "Reason", "ModificationTimestamp",
    ],
  },
  "public.OsmlsVisibilitySettings": {
    columns: [
      "Version", "BrokerageOnlyAllowed", "ChangedByMemberKey", "Reason", "ModificationTimestamp",
    ],
  },
  "public.Property": {
    columns: [
      "ListingKey", "ListingId", "StandardStatus", "PropertyType", "ListPrice", "OriginalListPrice", "ClosePrice", "CloseDate",
      "ListingContractDate", "OnMarketDate", "StreetNumber", "StreetName", "UnitNumber", "City", "StateOrProvince",
      "PostalCode", "UnparsedAddress", "BedroomsTotal", "BathroomsTotalInteger", "LivingArea", "LotSizeAcres", "YearBuilt",
      "PublicRemarks", "ListAgentKey", "ListOfficeKey", "OsmlsLocalFields", "OriginalEntryTimestamp", "ModificationTimestamp",
      "StatusChangeTimestamp", "PriceChangeTimestamp", "Latitude", "Longitude", "ShowingInstructions", "ShowingRequirements",
      "ShowingContactName", "ShowingContactPhone", "ShowingContactType", "LockBoxType", "LockBoxLocation", "CountyOrParish",
      "ParcelNumber", "OsmlsBuyerRepresentation", "BuyerAgentKey", "BuyerOfficeKey", "BuyerAgentFullName", "BuyerOfficeName",
      "OsmlsBrokerageKey", "OsmlsSeenBy", "InternetAddressDisplayYN",
    ],
  },
  "public.SavedSearch": {
    columns: [
      "SavedSearchKey", "MemberKey", "SavedSearchName", "ResourceName", "OsmlsCriteria", "SearchQueryHumanReadable",
      "OriginalEntryTimestamp", "ModificationTimestamp", "OsmlsActivitySeenThrough", "OsmlsActivitySeenAt",
      "OsmlsAlertFrequency", "OsmlsAlertSentThrough", "OsmlsAlertLastSentAt", "OsmlsAlertAttempts", "OsmlsAlertFailures",
      "OsmlsAlertPaused", "OsmlsAlertGeneration",
    ],
  },
  "public.account": {
    leftOut: "Sign-in credentials: each member's password, as its hash.",
    columnsLeftOut: [
      "id", "accountId", "providerId", "userId", "accessToken", "refreshToken", "idToken", "accessTokenExpiresAt",
      "refreshTokenExpiresAt", "scope", "password", "createdAt", "updatedAt",
    ],
  },
  "public.passkey": {
    leftOut: "Face or fingerprint sign-in keys. They work only at this installation's web address.",
    columnsLeftOut: [
      "id", "name", "publicKey", "userId", "credentialID", "counter", "deviceType", "backedUp", "transports", "createdAt",
      "aaguid",
    ],
  },
  "public.session": {
    leftOut: "Open sessions.",
    columnsLeftOut: [
      "id", "expiresAt", "token", "createdAt", "updatedAt", "ipAddress", "userAgent", "userId",
    ],
  },
  "public.twoFactor": {
    leftOut: "Two-step sign-in secrets and recovery codes.",
    columnsLeftOut: [
      "id", "secret", "backupCodes", "userId", "verified", "failedVerificationCount", "lockedUntil",
    ],
  },
  "public.user": {
    columns: [
      "id", "name", "email", "emailVerified", "image", "createdAt", "updatedAt", "twoFactorEnabled",
    ],
  },
  "public.verification": {
    leftOut: "One-time links not yet used, and sign-ins half done.",
    columnsLeftOut: [
      "id", "identifier", "value", "expiresAt", "createdAt", "updatedAt",
    ],
  },
};
