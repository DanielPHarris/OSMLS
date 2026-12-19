CREATE TABLE "OsmlsListingAgreement" (
	"ListingKey" uuid PRIMARY KEY NOT NULL,
	"ExpirationDate" date NOT NULL,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ALTER COLUMN "ChangedByMemberKey" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ALTER COLUMN "ChangedByMemberID" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ADD COLUMN "OsmlsChangedBySystem" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ADD COLUMN "OsmlsRule" text;--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ADD COLUMN "OsmlsRuleVersion" integer;--> statement-breakpoint
ALTER TABLE "OsmlsListingAgreement" ADD CONSTRAINT "OsmlsListingAgreement_ListingKey_Property_ListingKey_fk" FOREIGN KEY ("ListingKey") REFERENCES "public"."Property"("ListingKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ADD CONSTRAINT "HistoryTransactional_made_by_a_member_or_by_a_rule" CHECK (CASE WHEN "HistoryTransactional"."OsmlsChangedBySystem"
        THEN "HistoryTransactional"."ChangedByMemberKey" IS NULL AND "HistoryTransactional"."ChangedByMemberID" IS NULL AND "HistoryTransactional"."OsmlsRule" IS NOT NULL AND length(trim("HistoryTransactional"."OsmlsRule")) > 0 AND NOT "HistoryTransactional"."OsmlsStaffCorrection"
        ELSE "HistoryTransactional"."ChangedByMemberKey" IS NOT NULL AND "HistoryTransactional"."ChangedByMemberID" IS NOT NULL AND "HistoryTransactional"."OsmlsRule" IS NULL AND "HistoryTransactional"."OsmlsRuleVersion" IS NULL
      END);