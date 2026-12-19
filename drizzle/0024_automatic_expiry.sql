CREATE TABLE "OsmlsExpirationSettings" (
	"Version" integer PRIMARY KEY NOT NULL,
	"ExpiresAfterDays" jsonb NOT NULL,
	"NoticeDays" integer NOT NULL,
	"ChangedByMemberKey" uuid,
	"Reason" text,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "OsmlsExpirationSettings_ExpiresAfterDays_is_an_object" CHECK (jsonb_typeof("OsmlsExpirationSettings"."ExpiresAfterDays") = 'object'),
	CONSTRAINT "OsmlsExpirationSettings_NoticeDays_range" CHECK ("OsmlsExpirationSettings"."NoticeDays" BETWEEN 0 AND 60)
);
--> statement-breakpoint
ALTER TABLE "OsmlsListingAgreement" ADD COLUMN "OsmlsNoticeSentFor" date;--> statement-breakpoint
ALTER TABLE "OsmlsListingAgreement" ADD COLUMN "OsmlsExpiredNoticeOwed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "OsmlsExpirationSettings" ADD CONSTRAINT "OsmlsExpirationSettings_ChangedByMemberKey_Member_MemberKey_fk" FOREIGN KEY ("ChangedByMemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- The rules an installation begins with. Listings on the market, held or withdrawn leave it at the end of the
-- agreement's last day; a sale in progress never does by itself. The agent is told seven days before.
INSERT INTO "OsmlsExpirationSettings" ("Version", "ExpiresAfterDays", "NoticeDays")
VALUES (1, '{"Coming Soon": 0, "Active": 0, "Hold": 0, "Withdrawn": 0}'::jsonb, 7);
