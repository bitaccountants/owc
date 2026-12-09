import { unstable_cache } from "next/cache";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { MonthCount } from "@/lib/pulls";

/** Shown, and carried in links, for applications stored without a type. */
export const NO_TYPE = "(no type)";
export const TYPE_PAGE_SIZE = 50;

const UNFINISHED = ["pending", "in process"];

export type TypeSummary = {
  type: string;
  total: number;
  lastYear: number;
  last30Days: number;
  unfinished: number;
  /** Not yet decided among the applications of the last 12 months. */
  unfinishedLastYear: number;
  first: Date | null;
  latest: Date | null;
};

export type TypeFilters = { type: string; status?: string; society?: string; month?: string };

/** Link to a type's page, optionally narrowed to a status, a society or a month (YYYY-MM). */
export function typeHref({ type, status, society, month }: TypeFilters, page?: number) {
  const query = new URLSearchParams({ type });
  if (status) query.set("status", status);
  if (society) query.set("society", society);
  if (month) query.set("month", month);
  if (page && page > 1) query.set("page", String(page));
  return `/types?${query.toString()}`;
}

type SummaryRow = {
  type: string | null;
  total: number;
  last_year: number;
  last_30: number;
  unfinished: number;
  unfinished_year: number;
  first: Date | string | null;
  latest: Date | string | null;
};

// One pass over every application; kept for ten minutes because the Overview asks on every visit.
// The cache stores JSON, so dates come back as text and are turned into dates again below.
const summaryRows = unstable_cache(
  () => prisma.$queryRaw<SummaryRow[]>`
    SELECT NULLIF(btrim(type), '') AS type,
           COUNT(*)::int AS total,
           (COUNT(*) FILTER (WHERE application_date >= now() - interval '12 months'))::int AS last_year,
           (COUNT(*) FILTER (WHERE application_date >= now() - interval '30 days'))::int AS last_30,
           (COUNT(*) FILTER (WHERE lower(btrim(status)) IN ('pending', 'in process')))::int AS unfinished,
           (COUNT(*) FILTER (WHERE lower(btrim(status)) IN ('pending', 'in process')
                               AND application_date >= now() - interval '12 months'))::int AS unfinished_year,
           MIN(application_date) AS first,
           MAX(application_date) FILTER (WHERE application_date <= now()) AS latest
    FROM "application"
    GROUP BY 1`,
  ["application-type-summary"],
  { revalidate: 600 },
);

/** Every application type with its counts, largest first by the chosen period. */
export async function getTypeSummary(orderBy: "lastYear" | "total" = "lastYear"): Promise<TypeSummary[]> {
  const rows = await summaryRows();
  return rows
    .map((row) => ({
      type: row.type ?? NO_TYPE,
      total: row.total,
      lastYear: row.last_year,
      last30Days: row.last_30,
      unfinished: row.unfinished,
      unfinishedLastYear: row.unfinished_year,
      first: row.first ? new Date(row.first) : null,
      latest: row.latest ? new Date(row.latest) : null,
    }))
    .sort((a, b) => b[orderBy] - a[orderBy] || b.total - a.total || a.type.localeCompare(b.type));
}

function monthRange(month?: string) {
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return undefined;
  const [year, m] = month.split("-").map(Number);
  return { gte: new Date(Date.UTC(year, m - 1, 1)), lt: new Date(Date.UTC(year, m, 1)) };
}

/** Prisma filter for one type, narrowed by whichever of status, society and month are set. */
function whereFor({ type, status, society, month }: TypeFilters, skip?: "status" | "society" | "month") {
  const where: Prisma.ApplicationWhereInput = type === NO_TYPE ? { OR: [{ type: null }, { type: "" }] } : { type };
  if (status && skip !== "status") where.status = status;
  if (society && skip !== "society") where.society = society;
  const range = skip === "month" ? undefined : monthRange(month);
  if (range) where.application_date = range;
  return where;
}

/**
 * Everything one type's page shows. Each breakdown ignores its own filter, so the other
 * statuses, societies or months stay visible to switch to.
 */
export async function getTypeView(filters: TypeFilters, page = 1) {
  const all = whereFor({ type: filters.type });
  const where = whereFor(filters);
  const since = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);

  const [total, matching, lastYear, unfinished, range, statuses, societies, monthRows, applications] = await Promise.all([
    prisma.application.count({ where: all }),
    prisma.application.count({ where }),
    prisma.application.count({ where: { AND: [all, { application_date: { gte: since } }] } }),
    prisma.application.count({ where: { AND: [all, { status: { in: UNFINISHED, mode: "insensitive" } }] } }),
    prisma.application.aggregate({ where: all, _min: { application_date: true }, _max: { application_date: true } }),
    prisma.application.groupBy({
      by: ["status"],
      where: whereFor(filters, "status"),
      _count: { _all: true },
      orderBy: { _count: { status: "desc" } },
      take: 12,
    }),
    prisma.application.groupBy({
      by: ["society"],
      where: whereFor(filters, "society"),
      _count: { _all: true },
      orderBy: { _count: { society: "desc" } },
      take: 12,
    }),
    prisma.application.groupBy({
      by: ["application_date"],
      where: { AND: [whereFor(filters, "month"), { application_date: { not: null, lte: new Date() } }] },
      _count: { _all: true },
    }),
    prisma.application.findMany({
      where,
      orderBy: [{ application_date: { sort: "desc", nulls: "last" } }, { id: "desc" }],
      skip: (page - 1) * TYPE_PAGE_SIZE,
      take: TYPE_PAGE_SIZE,
      select: {
        id: true,
        application_number: true,
        application_date: true,
        full_name: true,
        property_number: true,
        block: true,
        society: true,
        status: true,
        issued_date: true,
      },
    }),
  ]);

  // Dates are grouped by day in the database and rolled up to months here; the last 24 with data are charted.
  const byMonth = new Map<string, number>();
  for (const row of monthRows) {
    const key = row.application_date!.toISOString().slice(0, 7);
    byMonth.set(key, (byMonth.get(key) ?? 0) + row._count._all);
  }
  const months: MonthCount[] = [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-24)
    .map(([month, count]) => ({ month, count }));

  return {
    total,
    matching,
    lastYear,
    unfinished,
    first: range._min.application_date,
    latest: range._max.application_date,
    statuses: statuses.map((row) => ({ status: row.status, count: row._count._all })),
    societies: societies.map((row) => ({ society: row.society, count: row._count._all })),
    months,
    applications,
  };
}
