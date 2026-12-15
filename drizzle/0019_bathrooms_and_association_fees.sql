ALTER TABLE "Property" ALTER COLUMN "BedroomsTotal" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "Property" ALTER COLUMN "BathroomsTotalInteger" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "OsmlsFieldDefinition" ADD COLUMN "Searchable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "Property" ADD CONSTRAINT "Property_rooms_unless_land" CHECK ("Property"."PropertyType" = 'Land' OR ("Property"."BedroomsTotal" IS NOT NULL AND "Property"."BathroomsTotalInteger" IS NOT NULL));--> statement-breakpoint
-- Bathrooms by type, and association dues. Listings that exist are given no answers, and land keeps any counts it has.
INSERT INTO "OsmlsFieldDefinition" ("FieldName", "DisplayName", "Kind", "Increment", "Minimum", "Maximum", "Choices", "PropertyTypes", "Searchable") VALUES
	('BathroomsFull', 'Full baths', 'number', 1, 0, 99, '{}', '{Residential}', true),
	('BathroomsThreeQuarter', 'Three-quarter baths', 'number', 1, 0, 99, '{}', '{Residential}', true),
	('BathroomsHalf', 'Half baths', 'number', 1, 0, 99, '{}', '{Residential}', true),
	('BathroomsOneQuarter', 'Quarter baths', 'number', 1, 0, 99, '{}', '{Residential}', true),
	('AssociationYN', 'Association', 'boolean', NULL, NULL, NULL, '{}', '{Residential,Land}', true),
	('AssociationFee', 'First association fee', 'amount', NULL, 0, NULL, '{}', '{Residential,Land}', false),
	('AssociationFeeFrequency', 'First fee is paid', 'choice', NULL, NULL, NULL, '{Monthly,Quarterly,Semi-Annually,Annually}', '{Residential,Land}', false),
	('AssociationFee2', 'Second association fee', 'amount', NULL, 0, NULL, '{}', '{Residential,Land}', false),
	('AssociationFee2Frequency', 'Second fee is paid', 'choice', NULL, NULL, NULL, '{Monthly,Quarterly,Semi-Annually,Annually}', '{Residential,Land}', false);
