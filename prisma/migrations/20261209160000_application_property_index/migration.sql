-- The property page finds every application of one property by its society, block and
-- number, compared without regard to case or surrounding spaces. The query in
-- lib/property-view.ts must use exactly these expressions for the index to serve it.
CREATE INDEX "application_property_idx" ON "public"."application" (
    lower(btrim(coalesce("society", ''))),
    lower(btrim(coalesce("block", ''))),
    lower(btrim(coalesce("property_number", '')))
);
