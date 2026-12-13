-- Attachments list is ordered by source date, newest first.
CREATE INDEX "attachment_item_source_modified_id_idx" ON "attachment_item"("source_modified" DESC, "id" DESC);
