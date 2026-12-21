CREATE TABLE "OsmlsVisibilitySettings" (
	"Version" integer PRIMARY KEY NOT NULL,
	"BrokerageOnlyAllowed" boolean NOT NULL,
	"ChangedByMemberKey" uuid,
	"Reason" text,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "OsmlsVisibilitySettings" ADD CONSTRAINT "OsmlsVisibilitySettings_ChangedByMemberKey_Member_MemberKey_fk" FOREIGN KEY ("ChangedByMemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
INSERT INTO "OsmlsVisibilitySettings" ("Version", "BrokerageOnlyAllowed") VALUES (1, false);
