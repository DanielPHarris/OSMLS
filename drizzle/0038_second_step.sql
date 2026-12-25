CREATE TABLE "OsmlsSignInSettings" (
	"Version" integer PRIMARY KEY NOT NULL,
	"SecondStepRequiredFor" text NOT NULL,
	"ChangedByMemberKey" uuid,
	"Reason" text,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "twoFactor" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backupCodes" text NOT NULL,
	"userId" text NOT NULL,
	"verified" boolean DEFAULT true,
	"failedVerificationCount" integer DEFAULT 0,
	"lockedUntil" timestamp
);
--> statement-breakpoint
ALTER TABLE "OsmlsAccountSecurity" ADD COLUMN "SecondStepSetupPending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "OsmlsAccountSecurity" ADD COLUMN "SecondStepSetupLink" text;--> statement-breakpoint
ALTER TABLE "OsmlsAccountSecurity" ADD COLUMN "SecondStepSetupLinkExpires" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "twoFactorEnabled" boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE "OsmlsSignInSettings" ADD CONSTRAINT "OsmlsSignInSettings_ChangedByMemberKey_Member_MemberKey_fk" FOREIGN KEY ("ChangedByMemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "twoFactor" ADD CONSTRAINT "twoFactor_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- As installed, a second step at sign-in is asked of nobody: anyone may turn it on.
INSERT INTO "OsmlsSignInSettings" ("Version", "SecondStepRequiredFor") VALUES (1, 'nobody');
--> statement-breakpoint
ALTER TABLE "OsmlsSignInSettings" ADD CONSTRAINT "OsmlsSignInSettings_for_valid" CHECK ("SecondStepRequiredFor" IN ('nobody', 'staff', 'everyone'));
