CREATE TABLE "OsmlsAssistant" (
	"AssistantKey" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"AgentKey" uuid NOT NULL,
	"AssistantMemberKey" uuid NOT NULL,
	"BrokerageKey" uuid NOT NULL,
	"Status" text NOT NULL,
	"RequestedTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"StartTimestamp" timestamp with time zone,
	"EndTimestamp" timestamp with time zone,
	CONSTRAINT "OsmlsAssistant_Status_valid" CHECK ("OsmlsAssistant"."Status" IN ('Requested', 'Active', 'Ended', 'Declined')),
	CONSTRAINT "OsmlsAssistant_not_oneself" CHECK ("OsmlsAssistant"."AgentKey" <> "OsmlsAssistant"."AssistantMemberKey"),
	CONSTRAINT "OsmlsAssistant_dates_match_status" CHECK (("OsmlsAssistant"."Status" IN ('Ended', 'Declined')) = ("OsmlsAssistant"."EndTimestamp" IS NOT NULL) AND ("OsmlsAssistant"."Status" IN ('Active', 'Ended')) = ("OsmlsAssistant"."StartTimestamp" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "OsmlsAssistantSettings" (
	"Version" integer PRIMARY KEY NOT NULL,
	"AppointedBy" text NOT NULL,
	"ChangedByMemberKey" uuid,
	"Reason" text,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "OsmlsAssistantSettings_AppointedBy_valid" CHECK ("OsmlsAssistantSettings"."AppointedBy" IN ('Agent', 'Broker', 'Staff'))
);
--> statement-breakpoint
ALTER TABLE "HistoryTransactional" DROP CONSTRAINT "HistoryTransactional_OsmlsCapacity_valid";--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ADD COLUMN "OsmlsOnBehalfOfMemberKey" uuid;--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ADD COLUMN "OsmlsOnBehalfOfMemberID" text;--> statement-breakpoint
ALTER TABLE "OsmlsAssistant" ADD CONSTRAINT "OsmlsAssistant_AgentKey_Member_MemberKey_fk" FOREIGN KEY ("AgentKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OsmlsAssistant" ADD CONSTRAINT "OsmlsAssistant_AssistantMemberKey_Member_MemberKey_fk" FOREIGN KEY ("AssistantMemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OsmlsAssistant" ADD CONSTRAINT "OsmlsAssistant_BrokerageKey_OsmlsBrokerage_BrokerageKey_fk" FOREIGN KEY ("BrokerageKey") REFERENCES "public"."OsmlsBrokerage"("BrokerageKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OsmlsAssistantSettings" ADD CONSTRAINT "OsmlsAssistantSettings_ChangedByMemberKey_Member_MemberKey_fk" FOREIGN KEY ("ChangedByMemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "OsmlsAssistant_one_open_each" ON "OsmlsAssistant" USING btree ("AgentKey","AssistantMemberKey") WHERE "OsmlsAssistant"."Status" IN ('Requested', 'Active');--> statement-breakpoint
CREATE INDEX "OsmlsAssistant_assistant_idx" ON "OsmlsAssistant" USING btree ("AssistantMemberKey");--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ADD CONSTRAINT "HistoryTransactional_OsmlsOnBehalfOfMemberKey_Member_MemberKey_fk" FOREIGN KEY ("OsmlsOnBehalfOfMemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ADD CONSTRAINT "HistoryTransactional_assistant_acts_for_someone" CHECK (("HistoryTransactional"."OsmlsCapacity" IS NOT DISTINCT FROM 'Assistant') = ("HistoryTransactional"."OsmlsOnBehalfOfMemberKey" IS NOT NULL) AND ("HistoryTransactional"."OsmlsOnBehalfOfMemberKey" IS NULL) = ("HistoryTransactional"."OsmlsOnBehalfOfMemberID" IS NULL));--> statement-breakpoint
ALTER TABLE "HistoryTransactional" ADD CONSTRAINT "HistoryTransactional_OsmlsCapacity_valid" CHECK ("HistoryTransactional"."OsmlsCapacity" IS NULL OR ("HistoryTransactional"."OsmlsCapacity" IN ('Responsible Broker', 'Manager', 'Administrator', 'Assistant') AND NOT "HistoryTransactional"."OsmlsStaffCorrection" AND NOT "HistoryTransactional"."OsmlsChangedBySystem"));--> statement-breakpoint
-- An installation begins, and an upgraded one carries on, with assistants appointed by MLS staff alone: nobody gains
-- a way to give another person access until the MLS chooses one.
INSERT INTO "OsmlsAssistantSettings" ("Version", "AppointedBy") VALUES (1, 'Staff');
