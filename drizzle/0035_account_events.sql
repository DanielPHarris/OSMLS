CREATE TABLE "OsmlsAccountEvent" (
	"EventKey" bigserial PRIMARY KEY NOT NULL,
	"UserId" text NOT NULL,
	"Kind" text NOT NULL,
	"At" timestamp with time zone DEFAULT now() NOT NULL,
	"IpAddress" text,
	"UserAgent" text,
	"ByMemberKey" uuid
);
--> statement-breakpoint
ALTER TABLE "OsmlsAccountEvent" ADD CONSTRAINT "OsmlsAccountEvent_UserId_user_id_fk" FOREIGN KEY ("UserId") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OsmlsAccountEvent" ADD CONSTRAINT "OsmlsAccountEvent_ByMemberKey_Member_MemberKey_fk" FOREIGN KEY ("ByMemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "OsmlsAccountEvent_user" ON "OsmlsAccountEvent" USING btree ("UserId","At");--> statement-breakpoint
CREATE INDEX "OsmlsAccountEvent_age" ON "OsmlsAccountEvent" USING btree ("At");--> statement-breakpoint
-- The record of an account is not to be rewritten, and not to be thinned out early. A row is never
-- changed, and is removed only once it is older than it is kept for (365 days: ACCOUNT_EVENTS_KEPT_DAYS
-- in src/lib/rules/local.ts, to be changed together with this).
CREATE FUNCTION osmls_account_event_is_kept() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."At" < now() - interval '365 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'OsmlsAccountEvent rows are not changed, and are kept for 365 days';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "OsmlsAccountEvent_kept"
  BEFORE UPDATE OR DELETE ON "OsmlsAccountEvent"
  FOR EACH ROW EXECUTE FUNCTION osmls_account_event_is_kept();
--> statement-breakpoint
CREATE TRIGGER "OsmlsAccountEvent_no_truncate"
  BEFORE TRUNCATE ON "OsmlsAccountEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION osmls_account_event_is_kept();
