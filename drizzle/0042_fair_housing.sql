CREATE TABLE "OsmlsFairHousingSettings" (
	"Version" integer PRIMARY KEY NOT NULL,
	"RemindersOn" boolean NOT NULL,
	"ChangedByMemberKey" uuid,
	"Reason" text,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "OsmlsFlag" DROP CONSTRAINT "OsmlsFlag_Category_valid";--> statement-breakpoint
ALTER TABLE "OsmlsFairHousingSettings" ADD CONSTRAINT "OsmlsFairHousingSettings_ChangedByMemberKey_Member_MemberKey_fk" FOREIGN KEY ("ChangedByMemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OsmlsFlag" ADD CONSTRAINT "OsmlsFlag_Category_valid" CHECK ("Category" IN ('Incorrect information', 'Photos', 'Remarks', 'Fair housing', 'Status not updated', 'Duplicate listing', 'Market time or relisting link', 'Other'));--> statement-breakpoint
INSERT INTO "OsmlsFairHousingSettings" ("Version", "RemindersOn") VALUES (1, true);
