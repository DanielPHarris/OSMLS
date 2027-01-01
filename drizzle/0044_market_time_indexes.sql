CREATE INDEX "Property_parcel_match_idx" ON "Property" USING btree (upper(regexp_replace(coalesce("ParcelNumber", ''), '[^A-Za-z0-9]', '', 'g')));--> statement-breakpoint
CREATE INDEX "Property_address_match_idx" ON "Property" USING btree (lower(trim("PostalCode")),lower(trim("StreetNumber")));--> statement-breakpoint
-- The database plans by statistics it keeps about what an index is written on, and has none for these two until the
-- table is next analysed, which on a table that changes little can be a long time. Until then it does not use them.
ANALYZE "Property";
