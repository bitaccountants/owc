-- Serves the application type pages: one type's applications, newest first.
CREATE INDEX "application_type_date_idx" ON "public"."application" ("type", "application_date" DESC);
