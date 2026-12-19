CREATE TABLE "OsmlsBrokerage" (
	"BrokerageKey" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"BrokerageName" text NOT NULL,
	"OriginalEntryTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "Office" ADD COLUMN "OsmlsBrokerageKey" uuid DEFAULT '00000000-0000-0000-0000-000000000000'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "Property" ADD COLUMN "OsmlsBrokerageKey" uuid DEFAULT '00000000-0000-0000-0000-000000000000'::uuid NOT NULL;--> statement-breakpoint
-- Every brokerage there is today, made a record. Until now a brokerage was worked out each time from how
-- offices were grouped: a main office and its branches, or an office standing alone. Each becomes one, named for
-- its main office, and keyed by that office's own key so that this is the same on every installation.
INSERT INTO "OsmlsBrokerage" ("BrokerageKey", "BrokerageName")
SELECT "OfficeKey", "OfficeName" FROM "Office" WHERE "MainOfficeKey" IS NULL;--> statement-breakpoint
UPDATE "Office" SET "OsmlsBrokerageKey" = coalesce("MainOfficeKey", "OfficeKey");--> statement-breakpoint
-- Each listing is held by the brokerage its office belongs to today. That is what was being worked out before,
-- so nobody's access changes with this. From here on it is a fact of the listing and does not follow the office.
UPDATE "Property" p SET "OsmlsBrokerageKey" = o."OsmlsBrokerageKey" FROM "Office" o WHERE o."OfficeKey" = p."ListOfficeKey";--> statement-breakpoint
ALTER TABLE "Office" ADD CONSTRAINT "Office_OsmlsBrokerageKey_OsmlsBrokerage_BrokerageKey_fk" FOREIGN KEY ("OsmlsBrokerageKey") REFERENCES "public"."OsmlsBrokerage"("BrokerageKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Property" ADD CONSTRAINT "Property_OsmlsBrokerageKey_OsmlsBrokerage_BrokerageKey_fk" FOREIGN KEY ("OsmlsBrokerageKey") REFERENCES "public"."OsmlsBrokerage"("BrokerageKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- An office or a listing entered without naming a brokerage is given one before it is stored. An office under
-- a main office takes that office's; an office standing alone begins a brokerage named for it. A listing takes
-- its office's. The all-zero key stands for "not named": it is the column's default, and is no brokerage, so a
-- row could not be stored with it.
CREATE FUNCTION osmls_office_brokerage() RETURNS trigger AS $$
BEGIN
  IF NEW."OsmlsBrokerageKey" = '00000000-0000-0000-0000-000000000000'::uuid THEN
    IF NEW."MainOfficeKey" IS NOT NULL THEN
      SELECT "OsmlsBrokerageKey" INTO NEW."OsmlsBrokerageKey" FROM "Office" WHERE "OfficeKey" = NEW."MainOfficeKey";
    ELSE
      INSERT INTO "OsmlsBrokerage" ("BrokerageName") VALUES (NEW."OfficeName") RETURNING "BrokerageKey" INTO NEW."OsmlsBrokerageKey";
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "Office_brokerage_when_not_named"
  BEFORE INSERT ON "Office"
  FOR EACH ROW EXECUTE FUNCTION osmls_office_brokerage();
--> statement-breakpoint
CREATE FUNCTION osmls_listing_brokerage() RETURNS trigger AS $$
BEGIN
  IF NEW."OsmlsBrokerageKey" = '00000000-0000-0000-0000-000000000000'::uuid THEN
    SELECT "OsmlsBrokerageKey" INTO NEW."OsmlsBrokerageKey" FROM "Office" WHERE "OfficeKey" = NEW."ListOfficeKey";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "Property_brokerage_when_not_named"
  BEFORE INSERT ON "Property"
  FOR EACH ROW EXECUTE FUNCTION osmls_listing_brokerage();
