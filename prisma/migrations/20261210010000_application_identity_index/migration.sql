-- The identity card page finds every application of one card by its digits alone, since cards
-- are stored both as 3520212345671 and as 35202-1234567-1. The query in lib/identity-view.ts
-- must use exactly this expression for the index to serve it.
CREATE INDEX "application_identity_idx" ON "public"."application" (regexp_replace("identity_card", '[^0-9]', '', 'g'));
