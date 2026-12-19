CREATE TABLE "OsmlsPosition" (
	"PositionKey" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"MemberKey" uuid NOT NULL,
	"Position" text NOT NULL,
	"BrokerageKey" uuid NOT NULL,
	"OfficeKey" uuid,
	"StartTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"EndTimestamp" timestamp with time zone,
	CONSTRAINT "OsmlsPosition_Position_valid" CHECK ("Position" IN ('Responsible Broker', 'Manager', 'Administrator')),
	CONSTRAINT "OsmlsPosition_ends_after_it_starts" CHECK ("OsmlsPosition"."EndTimestamp" IS NULL OR "OsmlsPosition"."EndTimestamp" >= "OsmlsPosition"."StartTimestamp")
);
--> statement-breakpoint
ALTER TABLE "Member" DROP CONSTRAINT "Member_OsmlsRole_valid";--> statement-breakpoint
ALTER TABLE "OsmlsPosition" ADD CONSTRAINT "OsmlsPosition_MemberKey_Member_MemberKey_fk" FOREIGN KEY ("MemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OsmlsPosition" ADD CONSTRAINT "OsmlsPosition_BrokerageKey_OsmlsBrokerage_BrokerageKey_fk" FOREIGN KEY ("BrokerageKey") REFERENCES "public"."OsmlsBrokerage"("BrokerageKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OsmlsPosition" ADD CONSTRAINT "OsmlsPosition_OfficeKey_Office_OfficeKey_fk" FOREIGN KEY ("OfficeKey") REFERENCES "public"."Office"("OfficeKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "OsmlsPosition_one_responsible_broker_an_office" ON "OsmlsPosition" USING btree ("OfficeKey") WHERE "Position" = 'Responsible Broker' AND "EndTimestamp" IS NULL AND "OfficeKey" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "OsmlsPosition_one_responsible_broker_a_brokerage" ON "OsmlsPosition" USING btree ("BrokerageKey") WHERE "Position" = 'Responsible Broker' AND "EndTimestamp" IS NULL AND "OfficeKey" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "OsmlsPosition_once_each_an_office" ON "OsmlsPosition" USING btree ("MemberKey","Position","OfficeKey") WHERE "EndTimestamp" IS NULL AND "OfficeKey" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "OsmlsPosition_once_each_a_brokerage" ON "OsmlsPosition" USING btree ("MemberKey","Position","BrokerageKey") WHERE "EndTimestamp" IS NULL AND "OfficeKey" IS NULL;--> statement-breakpoint
CREATE INDEX "OsmlsPosition_member_idx" ON "OsmlsPosition" USING btree ("MemberKey");--> statement-breakpoint
ALTER TABLE "Member" ADD CONSTRAINT "Member_OsmlsRole_valid" CHECK ("OsmlsRole" IN ('agent', 'brokerage', 'staff'));