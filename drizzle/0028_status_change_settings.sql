CREATE TABLE "OsmlsStatusChangeSettings" (
	"Version" integer PRIMARY KEY NOT NULL,
	"Rules" jsonb NOT NULL,
	"ChangedByMemberKey" uuid,
	"Reason" text,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "OsmlsStatusChangeSettings_Rules_is_an_object" CHECK (jsonb_typeof("OsmlsStatusChangeSettings"."Rules") = 'object')
);
--> statement-breakpoint
ALTER TABLE "OsmlsStatusChangeSettings" ADD CONSTRAINT "OsmlsStatusChangeSettings_ChangedByMemberKey_Member_MemberKey_fk" FOREIGN KEY ("ChangedByMemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- The rules an installation begins with, and an upgraded one carries on with: exactly the changes a listing agent
-- could make before this was a setting, each still for the agent. Nothing changes until staff change it.
INSERT INTO "OsmlsStatusChangeSettings" ("Version", "Rules")
VALUES (1, '{"Coming Soon": {"Active": "Agent", "Withdrawn": "Agent", "Canceled": "Agent"}, "Active": {"Active Under Contract": "Agent", "Pending": "Agent", "Hold": "Agent", "Withdrawn": "Agent", "Canceled": "Agent", "Expired": "Agent"}, "Active Under Contract": {"Active": "Agent", "Pending": "Agent", "Withdrawn": "Agent", "Canceled": "Agent"}, "Pending": {"Active": "Agent", "Closed": "Agent", "Withdrawn": "Agent", "Canceled": "Agent"}, "Hold": {"Active": "Agent", "Withdrawn": "Agent", "Canceled": "Agent", "Expired": "Agent"}, "Withdrawn": {"Active": "Agent", "Canceled": "Agent", "Expired": "Agent"}}'::jsonb);
