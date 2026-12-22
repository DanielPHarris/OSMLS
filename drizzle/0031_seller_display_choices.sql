ALTER TABLE "Property" ADD COLUMN "OsmlsSeenBy" text DEFAULT 'Everyone' NOT NULL;--> statement-breakpoint
ALTER TABLE "Property" ADD COLUMN "InternetAddressDisplayYN" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "Property" ADD CONSTRAINT "Property_OsmlsSeenBy_valid" CHECK ("OsmlsSeenBy" IN ('Everyone', 'Members only', 'Listing brokerage only'));