-- When the application's status was last compared with LDA. Lets the weekly update start with the ones waiting longest.
-- AlterTable
ALTER TABLE "public"."application" ADD COLUMN "checked_at" TIMESTAMPTZ(6);
