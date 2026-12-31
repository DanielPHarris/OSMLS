CREATE TABLE "OsmlsAiUsage" (
	"Month" text PRIMARY KEY NOT NULL,
	"Checks" integer DEFAULT 0 NOT NULL,
	"Unanswered" integer DEFAULT 0 NOT NULL,
	"OverLimit" integer DEFAULT 0 NOT NULL,
	"InputTokens" bigint DEFAULT 0 NOT NULL,
	"OutputTokens" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "OsmlsFairHousingSettings" ADD COLUMN "AiReading" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "OsmlsFairHousingSettings" ADD COLUMN "AiMonthlyLimit" integer DEFAULT 10000 NOT NULL;