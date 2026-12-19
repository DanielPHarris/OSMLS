ALTER TABLE "Property" ADD COLUMN "OsmlsBuyerRepresentation" text;--> statement-breakpoint
ALTER TABLE "Property" ADD COLUMN "BuyerAgentKey" uuid;--> statement-breakpoint
ALTER TABLE "Property" ADD COLUMN "BuyerOfficeKey" uuid;--> statement-breakpoint
ALTER TABLE "Property" ADD COLUMN "BuyerAgentFullName" text;--> statement-breakpoint
ALTER TABLE "Property" ADD COLUMN "BuyerOfficeName" text;--> statement-breakpoint
ALTER TABLE "Property" ADD CONSTRAINT "Property_BuyerAgentKey_Member_MemberKey_fk" FOREIGN KEY ("BuyerAgentKey") REFERENCES "public"."Member"("MemberKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Property" ADD CONSTRAINT "Property_BuyerOfficeKey_Office_OfficeKey_fk" FOREIGN KEY ("BuyerOfficeKey") REFERENCES "public"."Office"("OfficeKey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "Property" ADD CONSTRAINT "Property_OsmlsBuyerRepresentation_valid" CHECK ("OsmlsBuyerRepresentation" IN ('Agent of this MLS', 'Agent outside this MLS', 'No agent'));--> statement-breakpoint
ALTER TABLE "Property" ADD CONSTRAINT "Property_buyer_side_fits_its_representation" CHECK (CASE "Property"."OsmlsBuyerRepresentation"
        WHEN 'Agent of this MLS' THEN "Property"."BuyerAgentKey" IS NOT NULL AND "Property"."BuyerOfficeKey" IS NOT NULL AND "Property"."BuyerAgentFullName" IS NOT NULL AND "Property"."BuyerOfficeName" IS NOT NULL
        WHEN 'Agent outside this MLS' THEN "Property"."BuyerAgentKey" IS NULL AND "Property"."BuyerOfficeKey" IS NULL AND "Property"."BuyerAgentFullName" IS NOT NULL AND "Property"."BuyerOfficeName" IS NOT NULL
        ELSE "Property"."BuyerAgentKey" IS NULL AND "Property"."BuyerOfficeKey" IS NULL AND "Property"."BuyerAgentFullName" IS NULL AND "Property"."BuyerOfficeName" IS NULL
      END);