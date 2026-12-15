CREATE TABLE "OsmlsFieldDefinition" (
	"FieldName" text PRIMARY KEY NOT NULL,
	"DisplayName" text NOT NULL,
	"Kind" text NOT NULL,
	"Choices" text[] DEFAULT '{}'::text[] NOT NULL,
	"Increment" numeric,
	"Minimum" numeric,
	"Maximum" numeric,
	"PropertyTypes" text[] NOT NULL,
	"Retired" boolean DEFAULT false NOT NULL,
	"Position" serial NOT NULL,
	"ModificationTimestamp" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "OsmlsFieldDefinition_FieldName_valid" CHECK ("FieldName" ~ '^[A-Z][A-Za-z0-9]{1,63}$'),
	CONSTRAINT "OsmlsFieldDefinition_Kind_valid" CHECK ("Kind" IN ('number', 'amount', 'boolean', 'choice')),
	CONSTRAINT "OsmlsFieldDefinition_choices_for_a_choice" CHECK (("OsmlsFieldDefinition"."Kind" = 'choice') = (cardinality("OsmlsFieldDefinition"."Choices") > 0)),
	CONSTRAINT "OsmlsFieldDefinition_increment_for_a_number" CHECK (("OsmlsFieldDefinition"."Kind" = 'number') = ("OsmlsFieldDefinition"."Increment" IS NOT NULL)),
	CONSTRAINT "OsmlsFieldDefinition_Increment_positive" CHECK ("OsmlsFieldDefinition"."Increment" > 0),
	CONSTRAINT "OsmlsFieldDefinition_applies_somewhere" CHECK (cardinality("OsmlsFieldDefinition"."PropertyTypes") > 0)
);
--> statement-breakpoint
ALTER TABLE "Property" ADD CONSTRAINT "Property_OsmlsLocalFields_is_an_object" CHECK (jsonb_typeof("Property"."OsmlsLocalFields") = 'object');--> statement-breakpoint
-- The first two described fields. Listings that exist are given no answers.
INSERT INTO "OsmlsFieldDefinition" ("FieldName", "DisplayName", "Kind", "Increment", "Minimum", "Maximum", "PropertyTypes") VALUES
	('Stories', 'Number of stories', 'number', 1, 1, 200, '{Residential}'),
	('GarageSpaces', 'Garage spaces', 'number', 0.5, 0, 99, '{Residential}');
