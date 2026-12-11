CREATE TABLE "OsmlsSignInAttempt" (
	"AttemptKey" bigserial PRIMARY KEY NOT NULL,
	"Email" text NOT NULL,
	"AttemptedAt" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "OsmlsSignInAttempt_email" ON "OsmlsSignInAttempt" USING btree ("Email","AttemptedAt");--> statement-breakpoint
CREATE INDEX "OsmlsSignInAttempt_age" ON "OsmlsSignInAttempt" USING btree ("AttemptedAt");