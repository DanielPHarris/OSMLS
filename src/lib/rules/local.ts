/*
 * Local formats and limits. The defaults suit a United States MLS; an MLS
 * elsewhere would change them here.
 */
export const STATE_OR_PROVINCE_PATTERN = /^[A-Z]{2}$/;
export const POSTAL_CODE_PATTERN = /^\d{5}(-\d{4})?$/;
export const EARLIEST_YEAR_BUILT = 1600;
export const MAX_PHOTOS_PER_LISTING = 30;
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
export const MAX_DOCUMENTS_PER_LISTING = 25;
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
export const MAX_SEARCH_RESULTS = 100;
/** Listings on each page of the search list. Every match is on some page. */
export const SEARCH_PAGE_SIZE = 100;
// A member's saved work.
export const MAX_SAVED_SEARCHES_PER_MEMBER = 50;
export const MAX_COLLECTIONS_PER_MEMBER = 50;
export const MAX_LISTINGS_PER_COLLECTION = 200;
export const MAX_SAVED_NAME_LENGTH = 80;
// Saved-search activity. A page that leaves anything out says so.
export const MAX_ACTIVITY_LISTINGS = 100;
export const MAX_ACTIVITY_EVENTS_PER_LISTING = 10;
// Printable reports. A report that is cut short by either limit says so.
export const MAX_LISTINGS_PER_REPORT = 50;
export const MAX_PHOTOS_PER_REPORT = 6;
/** Where maps open when there is nothing to centre on and MAP_DEFAULT_VIEW is not set: the whole of the United States. */
export const DEFAULT_MAP_VIEW = { longitude: -98.6, latitude: 39.8, zoom: 3 };
/** Used when MAP_STYLE_URL is not set. Any MapLibre-compatible style URL works. */
export const DEFAULT_MAP_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
// Links shared with clients. Every link expires; there is no permanent one.
export const SHARE_EXPIRY_DAYS = [7, 30, 90] as const;
export const DEFAULT_SHARE_EXPIRY_DAYS = 30;
export const MAX_SHARE_NOTE_LENGTH = 500;
export const MAX_ACTIVE_SHARES_PER_MEMBER = 50;
export const MAX_SHARE_EMAILS_PER_DAY = 50;
// An ended link's record, with the keyed hash of its recipient, is deleted this long after it ended.
export const SHARE_RECORD_RETENTION_DAYS = 30;
// Scheduled email alerts. An alert pauses after this many sends in a row that
// the mail server refused, or this many whose outcome is not known.
export const MAX_ALERT_FAILURES = 5;
export const MAX_UNCERTAIN_ALERT_SENDS = 3;
// How long a "set your password" link works.
export const PASSWORD_LINK_HOURS = 24;
// How many links a member can have emailed to them within an hour by asking on the sign-in page.
export const FORGOTTEN_LINKS_PER_HOUR = 3;
// With no second step required at sign-in, NIST SP 800-63B-4 asks for 15.
export const MIN_PASSWORD_LENGTH = 15;
// How long the record of an account's sign-ins and security changes is kept. The database refuses to delete a
// younger row, by a number of days written in the migration that made the table: change both together.
export const ACCOUNT_EVENTS_KEPT_DAYS = 365;
// How long after an account last gave a code a trusted device may sign in without one. Signing in does not restart it.
export const TRUSTED_DEVICE_DAYS = 30;
// Face or fingerprint sign-in (src/lib/passkeys.ts). A member who has just signed in in full may set it up without
// being asked for anything again, for this long: long enough for the device to ask and be answered, and no longer.
export const PASSKEY_AFTER_SIGN_IN_SECONDS = 120;

// Compliance flags.
export const MAX_FLAGS_PER_MEMBER_PER_DAY = 20;
export const MAX_FLAG_TEXT_LENGTH = 1000;

/*
 * Signing in. After this many wrong passwords for one email address within the
 * window, further attempts on that address are refused, the right password
 * included, until the earliest of them is older than the window.
 */
export const SIGN_IN_FAILURES_ALLOWED = 5;
export const SIGN_IN_WINDOW_MINUTES = 15;
// Property types that are not asked for bedrooms and bathrooms. Every other type must give both.
// The database holds to the same rule (Property_rooms_unless_land in src/db/schema.ts).
export const TYPES_WITHOUT_ROOMS: readonly string[] = ["Land"];
export const hasRooms = (propertyType: string) => !TYPES_WITHOUT_ROOMS.includes(propertyType);
