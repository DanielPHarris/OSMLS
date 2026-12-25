CREATE TABLE "OsmlsAccountSecurity" (
	"UserId" text PRIMARY KEY NOT NULL,
	"PasswordChangeRequired" boolean DEFAULT false NOT NULL,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "OsmlsAccountSecurity" ADD CONSTRAINT "OsmlsAccountSecurity_UserId_user_id_fk" FOREIGN KEY ("UserId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;