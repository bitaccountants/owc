-- The schema declares application_number unique, but the init migration never created the index.
-- CreateIndex
CREATE UNIQUE INDEX "applications_application_number_key" ON "public"."application"("application_number");
