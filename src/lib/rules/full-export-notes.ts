/*
 * What a full export's tables and columns mean, in words, for someone who has
 * never seen OSMLS. It is written into every export (its README.md and its
 * manifest), so that an export can be understood without this source code.
 *
 * Every exported table is described here. So is every exported column, with one
 * exception: in the tables named after a resource of the RESO Data Dictionary,
 * a column whose name does not begin with "Osmls" is named after the field of
 * the same name in the Data Dictionary, and means what that field means. Some
 * of those have words here all the same, where OSMLS keeps to a list of values
 * of its own or the field needs saying how it is used. A test fails for a table
 * or column that has no words (tests/full-export.integration.test.ts).
 *
 * The facts about a column (its type, whether it must be filled in, what it
 * refers to) are not written here: the export reads them from the database, so
 * they cannot drift from it.
 */

import { DOCUMENT_PERMISSIONS, DOCUMENT_PERMISSION_LABELS, MEDIA_CATEGORIES, MEMBER_STATUSES, OFFICE_STATUSES, PROPERTY_TYPES, STANDARD_STATUSES } from "../lookups";

const oneOf = (values: readonly string[]) => `One of: ${values.join(", ")}.`;

/** The tables named after a RESO Data Dictionary resource. Their columns that do not begin with "Osmls" are that resource's fields. */
export const DATA_DICTIONARY_TABLES: readonly string[] = ["Property", "Member", "Office", "Media", "HistoryTransactional", "SavedSearch"];

/** Whether a column is one the Data Dictionary describes, and so is not described again here. */
export const describedByDataDictionary = (table: string, column: string) => DATA_DICTIONARY_TABLES.includes(table) && !column.startsWith("Osmls");

/** What a column means wherever it appears under this name, unless its table says otherwise. */
export const COMMON_COLUMNS: Readonly<Record<string, string>> = {
  ModificationTimestamp: "When this record was last changed.",
  OriginalEntryTimestamp: "When this record was made.",
  Version: "The number of this version of the setting. The highest is the one in force; the earlier ones are kept as its history.",
  ChangedByMemberKey: "The member of MLS staff who made this version. Empty for the first, which the installation made.",
  Reason: "Why the setting was changed, as that member of staff wrote it.",
};

export type TableNotes = { about: string; columns?: Readonly<Record<string, string>> };

export const EXPORT_NOTES: Readonly<Record<string, TableNotes>> = {
  Property: {
    about: "Listings, in every status, current and past.",
    columns: {
      ListingId: "The MLS number people see.",
      StandardStatus: oneOf(STANDARD_STATUSES),
      PropertyType: oneOf(PROPERTY_TYPES),
      InternetAddressDisplayYN: "Whether the street address, and the map position that would give it away, may be shown to clients and the public.",
      BuyerAgentKey: "On a closed listing whose buyer had an agent of this MLS: that agent.",
      BuyerOfficeKey: "The office that agent was in when the sale was recorded. It does not follow them if they move.",
      BuyerAgentFullName: "The buyer's agent's name as it was when the sale was recorded; for an agent outside this MLS, as it was typed.",
      BuyerOfficeName: "The buyer's agent's office, kept the same way.",
      OsmlsLocalFields: "As JSON: the answers to the fields this MLS added itself, by field name. The fields are described in the table OsmlsFieldDefinition. A number or an amount is a JSON number, a yes-or-no is true or false, and a choice is a string.",
      OsmlsBuyerRepresentation: "On a closed listing, how the buyer was represented: Agent of this MLS, Agent outside this MLS, or No agent. Empty on a listing that has not closed, or that closed before this was asked.",
      OsmlsBrokerageKey: "The brokerage that holds the listing agreement. It is a separate fact from the office that services the listing (ListOfficeKey) and the agent assigned to it (ListAgentKey).",
      OsmlsSeenBy: "Who sees the listing, on the seller's instruction: Everyone, Members only, or Listing brokerage only.",
    },
  },
  Member: {
    about: "Everyone with an account: agents, people who work for a brokerage, and MLS staff. Someone who has left is kept, with the status Inactive.",
    columns: {
      MemberStatus: oneOf(MEMBER_STATUSES),
      OfficeKey: "The member's office. Empty for MLS staff.",
      OsmlsRole: "The kind of member: agent (licensed to list and sell), brokerage (works for a brokerage and is not an agent), or staff (works for the MLS).",
      OsmlsCapabilities: "For MLS staff, what the account may administer: any of members, offices, settings, compliance, data, imports and staff.",
      OsmlsUserId: "The member's sign-in account, in the table user.",
    },
  },
  Office: {
    about: "Offices. A brokerage has one main office and may have branches; a branch names its main office in MainOfficeKey.",
    columns: {
      OfficeStatus: oneOf(OFFICE_STATUSES),
      MainOfficeKey: "For a branch, its brokerage's main office. Empty for a main office.",
      OsmlsBrokerageKey: "The brokerage the office belongs to.",
    },
  },
  Media: {
    about: "The photos and documents of listings: one record for each file. The files themselves are in the export's files folder.",
    columns: {
      ResourceRecordKey: "The listing the photo or document belongs to.",
      MediaCategory: oneOf(MEDIA_CATEGORIES),
      MediaType: "The kind of file, as a MIME type such as image/jpeg.",
      Order: "Its place among the listing's photos, or among its documents.",
      ShortDescription: "For a document, the name people see.",
      Permission: `Who is shown a document, besides MLS staff, who see every one. ${DOCUMENT_PERMISSIONS.map((p) => `${p}: ${DOCUMENT_PERMISSION_LABELS[p][0].toLowerCase()}${DOCUMENT_PERMISSION_LABELS[p].slice(1)}`).join("; ")}. The names are the Data Dictionary's, so Private is the widest and not the narrowest. Empty for a photo, which every member sees.`,
      OsmlsStoragePath: "The name of the file. In this export a photo is at files/ followed by this name, and a document at files/documents/ followed by it.",
      OsmlsFileSize: "The size of the file in bytes. Always given for a document.",
      OsmlsFileHash: "The SHA-256 hash of the file, in hexadecimal. Always given for a document.",
    },
  },
  HistoryTransactional: {
    about: "The history of changes: one record for each field that changed on a listing, a member or an office, with the value before and after, who made the change and when. A record is never altered or deleted.",
    columns: {
      ResourceName: "The kind of record that changed: Property for a listing, Member or Office.",
      ResourceRecordKey: "The key of the listing, member or office that changed.",
      ResourceRecordID: "Its number as people see it, as it was then.",
      FieldName: "The field that changed: a column of the record's own table, or a field the MLS added itself, by its name in the table OsmlsFieldDefinition. Some entries name something that is kept elsewhere. On a listing: Media (a photo added, removed or moved), Document, Document name and Document permission, ExpirationDate (the last day of the listing agreement, in the table OsmlsListingAgreement) and OsmlsRelistingLink. On a member: OsmlsPosition, OsmlsAssistant, Password, Passkey (face or fingerprint sign-in) and SecondStep.",
      PreviousValue: "The value before the change, as OSMLS recorded it at the time. It is text for a person to read, and is not always written as the table's own column writes it: a price may have no decimal places, a member or office may be given by name and number and not by key, and a change to a photo or document is told in words. Empty where there was no value before.",
      NewValue: "The value after the change, recorded in the same way. Empty where the value was taken away.",
      ChangeType: "The kind of change, in words, where OSMLS names one: for example, New Listing or Price Change.",
      ChangedByMemberKey: "The member who made the change. Empty where OSMLS made it by itself.",
      OsmlsStaffCorrection: "Yes when MLS staff made the change as a correction, and not the listing's own agent.",
      OsmlsCorrectionReason: "The reason staff gave for a correction.",
      OsmlsSequence: "The order changes were stored in, as a number that only goes up. It settles the order of changes made at the same instant.",
      OsmlsChangedBySystem: "Yes when OSMLS made the change by itself, by a rule, with no person acting. ChangedByMemberKey and ChangedByMemberID are then empty.",
      OsmlsRule: "The rule OSMLS applied, in words, as it stood at the time: for example, that a listing agreement had ended.",
      OsmlsRuleVersion: "The version of the settings that rule was read from, where it came from settings.",
      OsmlsCapacity: "The position the member acted in, where it was not as the listing's own agent or as MLS staff: Responsible Broker, Manager, Administrator or Assistant. Kept as it was then, whatever they hold since.",
      OsmlsAuthorizedBy: "For a listing moved to another brokerage: on whose word, as MLS staff wrote it.",
      OsmlsOnBehalfOfMemberKey: "Where an assistant made the change: the agent they acted for.",
      OsmlsOnBehalfOfMemberID: "That agent's member number, as it was then.",
    },
  },
  SavedSearch: {
    about: "Members' saved searches, with how each member is alerted to new activity. Private to the member who made each.",
    columns: {
      MemberKey: "The member whose search it is.",
      SearchQueryHumanReadable: "The search, in words, as it is shown to the member.",
      OsmlsCriteria: "The search itself, as JSON, in OSMLS's own form.",
      OsmlsActivitySeenThrough: "The history number (HistoryTransactional.OsmlsSequence) up to which the member has seen this search's activity.",
      OsmlsActivitySeenAt: "When that was last set.",
      OsmlsAlertFrequency: "How often activity is emailed to the member: daily or weekly. Empty means alerts are off.",
      OsmlsAlertSentThrough: "The history number up to which activity has been emailed.",
      OsmlsAlertLastSentAt: "When the last alert was sent, or when alerts were switched on or the search changed.",
      OsmlsAlertAttempts: "Sends begun whose outcome is not known.",
      OsmlsAlertFailures: "Sends in a row that the mail server did not take.",
      OsmlsAlertPaused: "Why sending has stopped until the member resumes it, if it has.",
      OsmlsAlertGeneration: "Goes up whenever the member changes the alert or the search. Of use only to OSMLS.",
    },
  },
  user: {
    about: "Sign-in accounts: one for each member, holding the name and address they sign in with. The table belongs to the sign-in library, which is why its names are in lower case. Passwords are not in the export.",
    columns: {
      id: "A key for the account. Member.OsmlsUserId refers to it.",
      name: "The member's name, as the sign-in library keeps it.",
      email: "The address the member signs in with.",
      emailVerified: "Whether the address has been confirmed, as the sign-in library records it.",
      image: "A picture for the account, which the sign-in library has a place for. OSMLS does not fill it in.",
      createdAt: "When the account was made, in UTC.",
      updatedAt: "When the account was last changed, in UTC.",
      twoFactorEnabled: "Whether the account has a second step at sign-in set up.",
    },
  },
  OsmlsAccountEvent: {
    about: "What has happened to each sign-in account: each sign-in and refusal, and each change to how the account is protected. A record is never altered, and is removed once it is older than the MLS keeps such records.",
    columns: {
      EventKey: "A number for the record, in the order records were written.",
      UserId: "The sign-in account it happened to.",
      Kind: "What happened, in words: for example, Signed in, or Password changed.",
      At: "When it happened.",
      IpAddress: "The network address it came from, as it was reported to the installation. Personal information.",
      UserAgent: "The browser or device it came from, as it described itself. Personal information.",
      ByMemberKey: "The member of staff who did it, where it was done to the account and not by its owner.",
    },
  },
  OsmlsAccountSecurity: {
    about: "What a sign-in account must do before it can be used. An account with no record here has nothing asked of it.",
    columns: {
      UserId: "The sign-in account.",
      PasswordChangeRequired: "Yes when the password no longer meets the rules, and a new one must be chosen at the next sign-in.",
      LockedDown: "Yes while staff have locked the account, believing it to be in someone else's hands.",
      SecondStepSetupPending: "Yes when staff have reset the account's second step and a new one has not yet been set up.",
      SecondStepSetupLinkExpires: "When the one-time link for setting up a new second step stops working.",
      SecondStepProvedAt: "When the account last gave a second-step code at sign-in, or proved a new authenticator.",
    },
  },
  OsmlsAiUsage: {
    about: "How much the MLS's own AI provider was asked in each month, as numbers only. No remarks, no answers and no member are kept.",
    columns: {
      Month: "The month, in the MLS's own calendar, as a year and a month: 2026-12.",
      Checks: "How many times the provider was asked to read remarks.",
      Unanswered: "How many of those it did not answer usefully, so that the built-in rules answered.",
      OverLimit: "How many times the built-in rules answered because the month's limit had been reached.",
      InputTokens: "The provider's own count of what it was sent.",
      OutputTokens: "The provider's own count of what it sent back.",
    },
  },
  OsmlsAssistant: {
    about: "Assistants: a member appointed to one agent, who may then act on that agent's own listings. One record for each appointment, kept when it ends.",
    columns: {
      AssistantKey: "A key for the appointment.",
      AgentKey: "The agent assisted.",
      AssistantMemberKey: "The member assisting them.",
      BrokerageKey: "The brokerage both were with when the appointment was made.",
      Status: "Requested (named by the agent and awaiting approval), Active, Ended (was active) or Declined (never was).",
      RequestedTimestamp: "When it was asked for.",
      StartTimestamp: "When it began.",
      EndTimestamp: "When it ended.",
    },
  },
  OsmlsAssistantSettings: {
    about: "How an assistant is appointed at this MLS. One record for each version of the setting.",
    columns: { AppointedBy: "Who appoints an assistant: the agent alone, the agent with a broker's approval, or MLS staff." },
  },
  OsmlsBrokerage: {
    about: "Brokerages: the firms that hold listing agreements, and that offices belong to.",
    columns: { BrokerageKey: "A key for the brokerage.", BrokerageName: "Its name." },
  },
  OsmlsCollection: {
    about: "Collections: a member's own named lists of listings. Private to the member who made each.",
    columns: { CollectionKey: "A key for the collection.", MemberKey: "The member whose collection it is.", CollectionName: "Its name." },
  },
  OsmlsCollectionListing: {
    about: "Which listings are in which collection: one record for each listing in each collection.",
    columns: {
      CollectionKey: "The collection.",
      ListingKey: "The listing in it.",
      AddedTimestamp: "When it was added.",
      AddedSequence: "The order of adding, for listings added at the same instant.",
    },
  },
  OsmlsCondition: {
    about: "Things noticed to be wrong with the installation, such as a backup that is overdue: from when, when it was last reported by email, and when it stopped being so.",
    columns: {
      ConditionKey: "A number for the record.",
      Condition: "What is wrong, by its short name.",
      Detail: "More about it, in words.",
      BeganAt: "When it was first noticed.",
      LastReportedAt: "When an email about it was last accepted by the mail server. Empty if none has been.",
      ClearedAt: "When it stopped being so. Empty while it still is.",
      ClearSettledAt: "When the email saying it had cleared was accepted, or it was settled that none was owed.",
    },
  },
  OsmlsDataConsumer: {
    about: "Outside systems allowed to read the data exchange feed. The key each one presents is not in the export.",
    columns: {
      ConsumerKey: "A key for the outside system.",
      ConsumerName: "Its name, as staff typed it.",
      CreatedByMemberKey: "The member of staff who let it in.",
      ExpirationTimestamp: "When its key stops working. Empty if the key does not expire by itself.",
      RevokedTimestamp: "When staff revoked it, if they did.",
      RevokedByMemberKey: "The member of staff who revoked it.",
      Feed: "Which feed it reads: full or public.",
    },
  },
  OsmlsDataRequest: {
    about: "The log of requests outside systems made to the feed: one record for each, with what was asked for and how many records were given.",
    columns: {
      RequestKey: "A number for the record, in the order requests were made.",
      ConsumerKey: "The outside system that asked.",
      RequestTimestamp: "When it asked.",
      ResourceName: "The kind of record asked for, such as Property.",
      Query: "The request's query, as it was sent.",
      Status: "The HTTP status of the answer, such as 200.",
      RecordCount: "How many records the answer held.",
      Feed: "The feed that answered: full or public.",
    },
  },
  OsmlsDraftPhoto: {
    about: "The photos of private drafts. The files are in the export's files folder, with the photos of listings.",
    columns: {
      PhotoKey: "A key for the photo.",
      DraftKey: "The draft it belongs to.",
      MediaType: "The kind of file, as a MIME type such as image/jpeg.",
      Order: "Its place among the draft's photos.",
      OsmlsStoragePath: "The name of the file. In this export it is at files/ followed by this name.",
    },
  },
  OsmlsEntityEvent: {
    about: "The feed's log of changes: one record each time a record the feed serves was made or changed, or entered or left a feed. Outside systems follow it in order to keep their copies true.",
    columns: {
      OsmlsEventKey: "The order records were written in.",
      EntityEventSequence: "The number an outside system follows. Empty until it is given, and then it never changes.",
      ResourceName: "The kind of record that changed, such as Property.",
      ResourceRecordKey: "The key of the record that changed. The record may since have gone: a photo or document that was removed is no longer in the table Media.",
      OsmlsFeeds: "The feeds the change concerns: full, public or both.",
      OsmlsEventTimestamp: "When it was written.",
    },
  },
  OsmlsExpirationSettings: {
    about: "When a listing leaves the market because its agreement has ended, as this MLS decides it. One record for each version of the setting.",
    columns: {
      ExpiresAfterDays: "As JSON: each listing status that expires, with how many days after the agreement's last day it does. A status not named never expires by itself.",
      NoticeDays: "How many days before the agreement's last day its agent is told. 0 sends no warning.",
    },
  },
  OsmlsExport: {
    about: "The log of files members exported from a search: who, what kind, from which search, and how many listings. It is not about a full export such as this one.",
    columns: {
      ExportKey: "A number for the record.",
      MemberKey: "The member who exported.",
      ExportTimestamp: "When.",
      Kind: "agent, for the member's own use, or client, a copy with only what a client may be given.",
      Criteria: "The search the listings came from, as JSON.",
      ListingCount: "How many listings the file held.",
      OmittedForStatus: "How many were left out of a client's file because of their status.",
      SearchCutOff: "Yes when the search found more listings than it reads, so that some were never considered.",
    },
  },
  OsmlsFairHousingSettings: {
    about: "Whether listing remarks are read for wording about who should live in a home, and by what. One record for each version of the setting.",
    columns: {
      RemindersOn: "Yes when reminders are given.",
      AiReading: "Yes when the MLS has chosen to have an AI provider of its own read remarks in place of the built-in rules.",
      AiMonthlyLimit: "How many such readings the MLS allows in a month.",
    },
  },
  OsmlsFieldDefinition: {
    about: "Listing fields this MLS added itself. The answers are in the table Property, in the column OsmlsLocalFields, under each field's name. A field no longer wanted is retired and never deleted.",
    columns: {
      FieldName: "The field's name, as it is used in OsmlsLocalFields, in the history and in saved searches.",
      DisplayName: "The name people see.",
      Kind: "number, amount (of money), boolean (yes or no) or choice.",
      Choices: "For a choice, the answers offered.",
      Increment: "For a number, what it goes up in: 1 for whole numbers, 0.5 for halves.",
      Minimum: "The least a number or amount may be, if there is a least.",
      Maximum: "The most it may be, if there is a most.",
      PropertyTypes: "The property types the field is asked for.",
      Retired: "Yes when the field is no longer asked.",
      Position: "The order fields are asked in.",
      Searchable: "Whether the search page offers the field.",
      Section: "The part of the entry form the field is asked in. Empty means the general part.",
    },
  },
  OsmlsFlag: {
    about: "Reports from members that something about a listing may be wrong, and what compliance staff decided. Who raised a report is confidential to compliance staff.",
    columns: {
      FlagKey: "A key for the report.",
      ListingKey: "The listing reported.",
      RaisedByMemberKey: "The member who reported it. Confidential.",
      Category: "The kind of concern, from the MLS's list.",
      Description: "The concern, in the member's words.",
      State: "Open, Resolved or Dismissed.",
      RaisedTimestamp: "When it was raised.",
      RaisedDate: "The calendar date it was raised, in the MLS's time zone.",
      ClosedByMemberKey: "The member of staff who closed it.",
      ClosedTimestamp: "When it was closed.",
      ClosingNote: "What staff wrote on closing it.",
    },
  },
  OsmlsImport: {
    about: "Files of new listings that staff uploaded. The record of each import is kept; what its rows held is not, once it is committed.",
    columns: {
      ImportKey: "A key for the import.",
      SourceName: "The system the file came from, as staff typed it.",
      Source: "The same name as it is compared: trimmed, single-spaced and in lower case.",
      FileName: "The file's name.",
      FileHash: "The SHA-256 hash of the file's contents, in hexadecimal.",
      State: "Previewed or Committed. Listings are made only when an import is committed.",
      CreatedByMemberKey: "The member of staff who uploaded it.",
      CommittedByMemberKey: "The member of staff who committed it.",
      CommittedTimestamp: "When it was committed.",
    },
  },
  OsmlsImportRow: {
    about: "The rows of each imported file, and what became of each.",
    columns: {
      ImportKey: "The import the row belongs to.",
      RowNumber: "Its place in the file, counting the first row after the header as 1.",
      Source: "The system the file came from, as in the import.",
      SourceListingId: "The listing's number in that system.",
      Outcome: "Accepted, Refused (not valid) or Duplicate (left out as a possible duplicate).",
      Reasons: "Why, as a JSON list of sentences.",
      Content: "What the row held, as JSON. Kept only while the import is a preview.",
      StructuralError: "Why the row could not be read as the header describes, if it could not.",
      ListingKey: "The listing made from this row.",
    },
  },
  OsmlsJobRun: {
    about: "Each run of the installation's scheduled work and of its backup: when, and how it ended.",
    columns: {
      RunKey: "A number for the record.",
      Job: "scheduled or backup.",
      StartedAt: "When it started.",
      FinishedAt: "When it finished.",
      Outcome: "Succeeded, Failed, or Skipped (another run was already going).",
      Tasks: "As JSON: what each part of the run did, as counts and reasons only.",
    },
  },
  OsmlsListingAgreement: {
    about: "The date each listing's agreement ends. Confidential to the listing's agent and MLS staff, and kept apart from the listing for that reason. A listing with no record here never expires by itself.",
    columns: {
      ListingKey: "The listing.",
      ExpirationDate: "The agreement's last day.",
      OsmlsNoticeSentFor: "The expiration date the agent was last warned about.",
      OsmlsExpiredNoticeOwed: "Yes when OSMLS has expired the listing and its agent has not yet been told.",
    },
  },
  OsmlsListingDraft: {
    about: "Listings a member has begun and not published. Private to the member who started each.",
    columns: {
      DraftKey: "A key for the draft.",
      MemberKey: "The member whose draft it is.",
      Answers: "As JSON: what has been typed so far, by field name, right or wrong.",
      Revision: "Goes up by one with every change to the draft.",
      ListingKey: "The listing the draft was published as. The record is then only a note that it was published.",
    },
  },
  OsmlsMailBlock: {
    about: "Addresses that asked for no more email. They are kept only as keyed hashes, so the addresses themselves are not here.",
    columns: {
      OsmlsAddressHash: "HMAC-SHA-256 of the address, trimmed and in lower case, keyed with the installation's secret (BETTER_AUTH_SECRET in its settings file, its text as UTF-8 being the key), in hexadecimal. With that secret an address can be tested against this list; without it the list cannot be used.",
      OriginalEntryTimestamp: "When the address asked.",
    },
  },
  OsmlsMarketTimeSettings: {
    about: "How this MLS counts a listing's time on the market. One record for each version of the setting.",
    columns: {
      AccumulatingStatuses: "The listing statuses in which days on the market are counted.",
      RelistingGapDays: "A relisting continues the earlier listing's count only if fewer than this many days passed between the earlier one leaving the market and the new one (see GapEndpoint).",
      BrokerageChangeResets: "Whether a relisting taken by a different brokerage starts from zero.",
      AddressFallback: "Whether a relisting may be recognised by its address where it cannot be by its parcel number.",
      GapEndpoint: "Where that gap ends: entered, the date the new listing was entered, or onMarket, the date it first went on the market.",
      TimeZone: "The time zone whose calendar dates are used for counting, by its IANA name.",
    },
  },
  OsmlsPosition: {
    about: "Who holds, or has held, a position in a brokerage. A record is never removed: a position is ended by giving its record an end.",
    columns: {
      PositionKey: "A key for the record.",
      MemberKey: "The member who holds or held it.",
      Position: "Responsible Broker, Manager or Administrator.",
      BrokerageKey: "The brokerage.",
      OfficeKey: "The office the position is for. Empty means the whole brokerage.",
      StartTimestamp: "When it began.",
      EndTimestamp: "When it ended. Empty while it is held.",
    },
  },
  OsmlsRelistingLink: {
    about: "Which earlier listing a listing continues, where compliance staff have said. With no record here, OSMLS works it out from the parcel number and address.",
    columns: { ListingKey: "The listing.", PredecessorKey: "The earlier listing it continues. Empty means staff have said it continues none." },
  },
  OsmlsShare: {
    about: "Links members gave clients, to a listing or to a collection. The key of each link is not in the export, so the links themselves cannot be made to work elsewhere.",
    columns: {
      ShareKey: "A key for the record.",
      MemberKey: "The member who made the link.",
      ListingKey: "The listing it shows, if it shows a listing.",
      CollectionKey: "The collection it shows, if it shows a collection. Both are empty once a shared collection has been deleted.",
      ExpirationTimestamp: "When the link stops working.",
      OsmlsRevokedTimestamp: "When the member revoked it, if they did.",
      OsmlsRecipientEmail: "The address the link was emailed to. Deleted when the link ends, or when its recipient asks for no more email.",
      OsmlsRecipientHash: "The keyed hash of that address, made as in the table OsmlsMailBlock. It stays when the address is deleted.",
      OsmlsSentTimestamp: "When it was emailed, if it was.",
    },
  },
  OsmlsSignInAttempt: {
    about: "Sign-in attempts that did not succeed, kept for about a day and only to limit guessing at passwords. No password is kept.",
    columns: {
      AttemptKey: "A number for the record.",
      Email: "The address that was tried, in lower case. It need not belong to an account.",
      AttemptedAt: "When.",
    },
  },
  OsmlsSignInSettings: {
    about: "Who must have a second step at sign-in at this MLS. One record for each version of the setting.",
    columns: {
      SecondStepRequiredFor: "Who it is asked of: nobody, staff or everyone.",
      TrustedDevicesAllowed: "Whether a member may have a device of their own trusted, so that it is not asked for a code at every sign-in.",
    },
  },
  OsmlsStatusChangeSettings: {
    about: "Who may make each change of a listing's status at this MLS. One record for each version of the setting.",
    columns: { Rules: "As JSON: for a status a listing is in, and one it might go to, Agent or Office. A change not named is for MLS staff." },
  },
  OsmlsVisibilitySettings: {
    about: "Whether this MLS takes listings filed for their brokerage alone, seen by no other member. One record for each version of the setting.",
    columns: { BrokerageOnlyAllowed: "Yes when it does." },
  },
};

/** The words for a column: its table's own, or those for its name wherever it appears. Undefined for one the Data Dictionary describes. */
export const columnNote = (table: string, column: string): string | undefined => EXPORT_NOTES[table]?.columns?.[column] ?? (describedByDataDictionary(table, column) ? undefined : COMMON_COLUMNS[column]);
