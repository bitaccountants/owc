// Workers report run progress and failures here. PostgreSQL stays private:
// the worker only needs this URL and PULL_INGEST_TOKEN.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { WORKERS } from "@/lib/pulls";
import { isWorker } from "@/lib/pull-auth";
import { addCompleteMonths, ldaConnectionsPerJob } from "@/lib/settings";

const LOG_LIMIT = 200_000;

const text = (max: number) => z.string().max(max).nullish();
const date = z.coerce.date().nullish();

const applicationSchema = z.object({
  application_number: z.number().int().positive(),
  type: text(100),
  application_date: date,
  due_date: date,
  property_number: text(2000),
  block: text(2000),
  society: text(2000),
  identity_card: text(50),
  full_name: text(200),
  father_name: text(200),
  comments: text(20000),
  issued_date: date,
  status: text(2000),
  link: text(4000),
});

const attachmentSchema = z.object({
  source_url: z.string().min(1).max(2000),
  relative_path: z.string().min(1).max(2000),
  name: z.string().min(1).max(500),
  source_modified: z.string().max(60).nullish(),
  bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  media_type: z.string().max(100).nullish(),
  storage_ref: z.string().min(1).max(500),
  application_number: z.number().int().positive().nullish(),
  scan_status: z.string().max(20).default("pending"),
});

const bodySchema = z.object({
  run: z.object({
    id: z.number().int().positive().optional(),
    worker: z.enum(WORKERS),
    trigger: z.enum(["schedule", "manual", "retry"]).default("schedule"),
    status: z.enum(["queued", "running", "succeeded", "partial", "failed"]),
    started_at: z.coerce.date().optional(),
    finished_at: z.coerce.date().optional(),
    new_count: z.number().int().min(0).optional(),
    failed_count: z.number().int().min(0).optional(),
    message: z.string().max(2000).optional(),
    external_url: z.url().optional(),
    /** Text appended to the stored log. */
    log_append: z.string().optional(),
  }),
  /** When true, application records replace what is stored instead of only filling gaps. */
  refresh: z.boolean().default(false),
  /** Application records captured on this run. Existing numbers are left untouched unless refresh is set. */
  applications: z.array(applicationSchema).max(1000).default([]),
  /** Status changes found by the weekly update: only these four fields are written, as update.py did. */
  updates: z
    .array(
      z.object({
        application_number: z.number().int().positive(),
        status: z.string().min(1).max(2000),
        link: text(4000),
        comments: text(20000),
        issued_date: date,
      }),
    )
    .max(1000)
    .default([]),
  /** Finished months (YYMM) whose last application number the worker has just confirmed. */
  months_complete: z.array(z.number().int().min(1001).max(9912)).max(120).default([]),
  /** Applications compared with LDA on this run, whether or not anything changed. */
  checked: z.array(z.number().int().positive()).max(5000).default([]),
  /** Files the attachment worker has stored. Known files are left untouched. */
  attachments: z.array(attachmentSchema).max(1000).default([]),
  errors: z
    .array(
      z.object({
        target: z.string().min(1).max(2000),
        reason: z.string().min(1).max(100),
        detail: z.string().max(4000).optional(),
      }),
    )
    .max(5000)
    .default([]),
  /** Targets that succeeded on this run and should leave the error list. */
  resolved: z.array(z.string().min(1).max(2000)).max(5000).default([]),
});

export async function POST(request: NextRequest) {
  if (!isWorker(request)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }
  // PostgreSQL text cannot hold NUL characters; one in a comment would otherwise reject the whole report.
  const raw = (await request.text()).replace(/\\u0000/g, "");
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid body", issues: parsed.error.issues }, { status: 400 });
  }
  const { run, refresh, applications, updates, checked, months_complete, attachments, errors, resolved } = parsed.data;
  const { id, log_append, ...fields } = run;

  const existing = id ? await prisma.pullRun.findUnique({ where: { id } }) : null;
  if (id && !existing) {
    return NextResponse.json({ message: `Run ${id} does not exist` }, { status: 404 });
  }
  const log = log_append
    ? ((existing?.log ?? "") + log_append).slice(-LOG_LIMIT)
    : undefined;
  const saved = existing
    ? await prisma.pullRun.update({ where: { id: existing.id }, data: { ...fields, log } })
    : await prisma.pullRun.create({ data: { ...fields, log } });

  let inserted = 0;
  if (refresh) {
    for (const application of applications) {
      await prisma.application.upsert({
        where: { application_number: application.application_number },
        create: application,
        update: application,
      });
      inserted++;
    }
  } else if (applications.length) {
    inserted = (await prisma.application.createMany({ data: applications, skipDuplicates: true })).count;
  }

  for (const { application_number, ...change } of updates) {
    await prisma.application.updateMany({ where: { application_number }, data: change });
  }
  if (checked.length > 0) {
    await prisma.application.updateMany({
      where: { application_number: { in: checked } },
      data: { checked_at: new Date() },
    });
  }

  await addCompleteMonths(months_complete);

  let catalogued = 0;
  if (attachments.length > 0) {
    await prisma.attachmentItem.createMany({
      data: attachments.map((file) => ({
        source_url: file.source_url,
        relative_path: file.relative_path,
        name: file.name,
        source_size: file.bytes,
        source_modified: file.source_modified ?? null,
      })),
      skipDuplicates: true,
    });
    const items = await prisma.attachmentItem.findMany({
      where: { source_url: { in: attachments.map((file) => file.source_url) } },
      select: { id: true, source_url: true },
    });
    const idByUrl = new Map(items.map((item) => [item.source_url, item.id]));
    const created = await prisma.attachmentVersion.createMany({
      data: attachments.flatMap((file) => {
        const item_id = idByUrl.get(file.source_url);
        return item_id
          ? [{
              item_id,
              sha256: file.sha256,
              bytes: file.bytes,
              media_type: file.media_type ?? null,
              storage_ref: file.storage_ref,
              application_number: file.application_number ?? null,
              scan_status: file.scan_status,
            }]
          : [];
      }),
      skipDuplicates: true,
    });
    catalogued = created.count;

    // A known file keeps its row, but the worker's manifests are the record of where each file now
    // lives: a file copied again after an interrupted run has a new storage reference. An application
    // number read later is taken too; a missing one never clears one already found.
    const known = attachments
      .map((file) => ({ ...file, item_id: idByUrl.get(file.source_url) }))
      .filter((file): file is typeof file & { item_id: number } => file.item_id !== undefined);
    if (known.length > 0) {
      await prisma.$executeRaw`
        UPDATE attachment_version AS v
        SET storage_ref = x.storage_ref,
            application_number = CASE WHEN x.scan_status = 'matched' THEN x.application_number ELSE v.application_number END,
            scan_status = CASE WHEN x.scan_status = 'matched' THEN 'matched' ELSE v.scan_status END
        FROM unnest(
          ${known.map((file) => file.item_id)}::int[],
          ${known.map((file) => file.sha256)}::text[],
          ${known.map((file) => file.storage_ref)}::text[],
          ${known.map((file) => file.application_number ?? null)}::int[],
          ${known.map((file) => file.scan_status)}::text[]
        ) AS x(item_id, sha256, storage_ref, application_number, scan_status)
        WHERE v.item_id = x.item_id
          AND v.sha256 = x.sha256
          AND (v.storage_ref IS DISTINCT FROM x.storage_ref
               OR (x.scan_status = 'matched' AND v.application_number IS DISTINCT FROM x.application_number))`;
    }
  }

  for (const error of errors) {
    await prisma.pullError.upsert({
      where: { worker_target: { worker: run.worker, target: error.target } },
      create: { ...error, worker: run.worker, run_id: saved.id },
      update: {
        reason: error.reason,
        detail: error.detail,
        run_id: saved.id,
        status: "open",
        attempts: { increment: 1 },
      },
    });
  }
  if (resolved.length > 0) {
    await prisma.pullError.updateMany({
      where: { worker: run.worker, target: { in: resolved } },
      data: { status: "resolved", run_id: saved.id },
    });
  }
  // Application workers read their allowed number of parallel requests from every answer.
  const concurrency = run.worker === "applications" ? await ldaConnectionsPerJob() : undefined;
  return NextResponse.json({ run_id: saved.id, inserted, catalogued, concurrency });
}
