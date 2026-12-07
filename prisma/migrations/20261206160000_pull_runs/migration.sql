-- CreateTable
CREATE TABLE "public"."pull_run" (
    "id" SERIAL NOT NULL,
    "worker" VARCHAR(40) NOT NULL,
    "trigger" VARCHAR(20) NOT NULL DEFAULT 'schedule',
    "status" VARCHAR(20) NOT NULL DEFAULT 'queued',
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "new_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    "log" TEXT,
    "external_url" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pull_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."pull_error" (
    "id" SERIAL NOT NULL,
    "run_id" INTEGER,
    "worker" VARCHAR(40) NOT NULL,
    "target" TEXT NOT NULL,
    "reason" VARCHAR(100) NOT NULL,
    "detail" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "status" VARCHAR(20) NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pull_error_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pull_run_created_at_idx" ON "public"."pull_run"("created_at");

-- CreateIndex
CREATE INDEX "pull_error_status_idx" ON "public"."pull_error"("status");

-- CreateIndex
CREATE UNIQUE INDEX "pull_error_worker_target_key" ON "public"."pull_error"("worker", "target");

-- AddForeignKey
ALTER TABLE "public"."pull_error" ADD CONSTRAINT "pull_error_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."pull_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "public"."attachment_item" (
    "id" SERIAL NOT NULL,
    "source_url" TEXT NOT NULL,
    "relative_path" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "source_size" BIGINT,
    "source_modified" VARCHAR(60),
    "first_seen" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachment_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."attachment_version" (
    "id" SERIAL NOT NULL,
    "item_id" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "bytes" BIGINT NOT NULL,
    "media_type" VARCHAR(100),
    "storage_ref" TEXT,
    "application_number" INTEGER,
    "scan_status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "review_state" VARCHAR(20) NOT NULL DEFAULT 'auto',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachment_version_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attachment_item_source_url_key" ON "public"."attachment_item"("source_url");

-- CreateIndex
CREATE INDEX "attachment_item_name_idx" ON "public"."attachment_item"("name");

-- CreateIndex
CREATE UNIQUE INDEX "attachment_version_item_id_sha256_key" ON "public"."attachment_version"("item_id", "sha256");

-- CreateIndex
CREATE INDEX "attachment_version_application_number_idx" ON "public"."attachment_version"("application_number");

-- AddForeignKey
ALTER TABLE "public"."attachment_version" ADD CONSTRAINT "attachment_version_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."attachment_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
