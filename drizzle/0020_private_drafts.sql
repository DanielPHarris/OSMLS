CREATE TABLE "OsmlsDraftPhoto" (
	"PhotoKey" uuid PRIMARY KEY NOT NULL,
	"DraftKey" uuid NOT NULL,
	"MediaType" text NOT NULL,
	"Order" integer NOT NULL,
	"OsmlsStoragePath" text NOT NULL,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "OsmlsListingDraft" (
	"DraftKey" uuid PRIMARY KEY NOT NULL,
	"MemberKey" uuid NOT NULL,
	"Answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"Revision" integer DEFAULT 1 NOT NULL,
	"OriginalEntryTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "OsmlsListingDraft_Answers_is_an_object" CHECK (jsonb_typeof("OsmlsListingDraft"."Answers") = 'object')
);
--> statement-breakpoint
ALTER TABLE "OsmlsFieldDefinition" ADD COLUMN "Section" text;--> statement-breakpoint
ALTER TABLE "OsmlsDraftPhoto" ADD CONSTRAINT "OsmlsDraftPhoto_DraftKey_OsmlsListingDraft_DraftKey_fk" FOREIGN KEY ("DraftKey") REFERENCES "public"."OsmlsListingDraft"("DraftKey") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "OsmlsListingDraft" ADD CONSTRAINT "OsmlsListingDraft_MemberKey_Member_MemberKey_fk" FOREIGN KEY ("MemberKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "OsmlsDraftPhoto_DraftKey_idx" ON "OsmlsDraftPhoto" USING btree ("DraftKey");--> statement-breakpoint
CREATE INDEX "OsmlsListingDraft_MemberKey_idx" ON "OsmlsListingDraft" USING btree ("MemberKey","ModificationTimestamp");--> statement-breakpoint
-- The fields OSMLS itself described go beside what they belong with. Any other keeps no section until its MLS gives it one.
UPDATE "OsmlsFieldDefinition" SET "Section" = 'Property' WHERE "FieldName" IN ('BathroomsFull', 'BathroomsThreeQuarter', 'BathroomsHalf', 'BathroomsOneQuarter', 'Stories');--> statement-breakpoint
UPDATE "OsmlsFieldDefinition" SET "Section" = 'Association' WHERE "FieldName" IN ('AssociationYN', 'AssociationFee', 'AssociationFeeFrequency', 'AssociationFee2', 'AssociationFee2Frequency');
