import prisma from "@/lib/prisma";
import { clampPage } from "@/lib/paging";

export const WORKERS = ["applications", "attachments"] as const;
export type Worker = (typeof WORKERS)[number];

export const WORKER_LABEL: Record<string, string> = {
  applications: "Applications",
  attachments: "Attachments",
};

export type MonthCount = { month: string; count: number };

/**
 * Runs a query against the pull tables. Returns the fallback when the tables
 * have not been migrated yet, so pages can show a setup notice instead of failing.
 */
async function pullQuery<T>(query: () => Promise<T>, fallback: T): Promise<{ data: T; ready: boolean }> {
  try {
    return { data: await query(), ready: true };
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2021" || code === "P2022") return { data: fallback, ready: false };
    throw error;
  }
}

export async function getApplicationStats() {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [total, latest, addedLast30Days] = await Promise.all([
    prisma.application.count(),
    prisma.application.aggregate({ _max: { application_date: true } }),
    prisma.application.count({ where: { created_at: { gte: since } } }),
  ]);
  return { total, latestApplicationDate: latest._max.application_date, addedLast30Days };
}

/** Applications per month of application date, for the last `months` months that have data. */
export async function getApplicationsByMonth(months = 14): Promise<MonthCount[]> {
  const rows = await prisma.$queryRaw<{ month: Date; count: bigint }[]>`
    SELECT date_trunc('month', application_date) AS month, COUNT(*) AS count
    FROM "application"
    WHERE application_date IS NOT NULL AND application_date <= now()
    GROUP BY 1
    ORDER BY 1 DESC
    LIMIT ${months}`;
  return rows
    .reverse()
    .map((row) => ({ month: row.month.toISOString().slice(0, 7), count: Number(row.count) }));
}

export function getRuns(take = 50, worker?: string) {
  return pullQuery(
    () =>
      prisma.pullRun.findMany({
        where: worker ? { worker } : undefined,
        orderBy: { created_at: "desc" },
        take,
      }),
    [],
  );
}

/** One page of runs, newest first; a page past the end becomes the last page. */
export function getRunsPage(page: number, pageSize: number, worker?: string) {
  return pullQuery(
    async () => {
      const where = worker ? { worker } : undefined;
      const total = await prisma.pullRun.count({ where });
      const shown = clampPage(page, pageSize, total);
      const rows = await prisma.pullRun.findMany({
        where,
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        skip: (shown.page - 1) * pageSize,
        take: pageSize,
      });
      return { rows, total, ...shown };
    },
    { rows: [], total: 0, page: 1, pages: 1 },
  );
}

export function getRun(id: number) {
  return pullQuery(() => prisma.pullRun.findUnique({ where: { id }, include: { errors: true } }), null);
}

export function getOpenErrors(take = 200) {
  return pullQuery(
    () =>
      prisma.pullError.findMany({
        where: { status: { in: ["open", "queued"] } },
        orderBy: { updated_at: "desc" },
        take,
      }),
    [],
  );
}

/** One page of open and queued errors, most recently seen first, with how many of each there are. */
export function getErrorsPage(page: number, pageSize: number) {
  return pullQuery(
    async () => {
      const where = { status: { in: ["open", "queued"] } };
      const [total, open] = await Promise.all([
        prisma.pullError.count({ where }),
        prisma.pullError.count({ where: { status: "open" } }),
      ]);
      const shown = clampPage(page, pageSize, total);
      const rows = await prisma.pullError.findMany({
        where,
        orderBy: [{ updated_at: "desc" }, { id: "desc" }],
        skip: (shown.page - 1) * pageSize,
        take: pageSize,
      });
      return { rows, total, open, queued: total - open, ...shown };
    },
    { rows: [], total: 0, open: 0, queued: 0, page: 1, pages: 1 },
  );
}

export function getErrorSummary() {
  return pullQuery(
    () =>
      prisma.pullError.groupBy({
        by: ["worker", "reason"],
        where: { status: "open" },
        _count: { _all: true },
        orderBy: { _count: { reason: "desc" } },
      }),
    [],
  );
}

export function formatDuration(start: Date | null, end: Date | null) {
  if (!start) return "";
  const seconds = Math.max(0, Math.round(((end ?? new Date()).getTime() - start.getTime()) / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const text = h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
  return end ? text : `${text} so far`;
}
