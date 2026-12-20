CREATE TABLE "OsmlsEntityEvent" (
	"OsmlsEventKey" bigserial PRIMARY KEY NOT NULL,
	"EntityEventSequence" bigint,
	"ResourceName" text NOT NULL,
	"ResourceRecordKey" text NOT NULL,
	"OsmlsFeeds" text[] NOT NULL,
	"OsmlsEventTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "OsmlsEntityEvent_EntityEventSequence_unique" UNIQUE("EntityEventSequence")
);
--> statement-breakpoint
CREATE INDEX "OsmlsEntityEvent_unnumbered_idx" ON "OsmlsEntityEvent" USING btree ("OsmlsEventKey") WHERE "OsmlsEntityEvent"."EntityEventSequence" IS NULL;