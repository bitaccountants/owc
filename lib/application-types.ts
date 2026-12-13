import { unstable_cache } from "next/cache";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { clampPage } from "@/lib/paging";
import type { MonthCount } from "@/lib/pulls";

/** Shown, and carried in links, for applications stored without a type. */
export const NO_TYPE = "(no type)";

const UNFINISHED = ["pending", "in process"];

type Counts = {
  total: number;
  lastYear: number;
  last30Days: number;
  unfinished: number;
  /** Not yet decided among the applications of the last 12 months. */
  unfinishedLastYear: number;
  first: Date | null;
  latest: Date | null;
};

/** One type as LDA writes it, with the group it belongs to and the stage and wing its wording carries. */
export type TypeSummary = Counts & { type: string; group: string; stage: string | null; wing: string | null };
/** Types that mean the same service, counted together. */
export type GroupSummary = Counts & { group: string; types: number };

/** A page is about one group or one type, optionally narrowed to a status, a society or a month (YYYY-MM). */
export type TypeFilters = { type?: string; group?: string; status?: string; society?: string; month?: string };

export function typeHref({ type, group, status, society, month }: TypeFilters, page?: number) {
  const query = new URLSearchParams(type ? { type } : { group: group ?? "" });
  if (status) query.set("status", status);
  if (society) query.set("society", society);
  if (month) query.set("month", month);
  if (page && page > 1) query.set("page", String(page));
  return `/types?${query.toString()}`;
}

type SummaryRow = {
  type: string | null;
  group: string | null;
  stage: string | null;
  wing: string | null;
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
    SELECT t.type, g."group", g.stage, g.wing, t.total, t.last_year, t.last_30, t.unfinished, t.unfinished_year, t.first, t.latest
    FROM (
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
      GROUP BY 1
    ) t
    LEFT JOIN "application_type_group" g ON g.type = COALESCE(t.type, ${NO_TYPE})`,
  ["application-type-summary-v2"],
  { revalidate: 600 },
);

const bySize = <T extends Counts>(orderBy: "lastYear" | "total", name: (row: T) => string) => (a: T, b: T) =>
  b[orderBy] - a[orderBy] || b.total - a.total || name(a).localeCompare(name(b));

/** Every application type with its counts, largest first by the chosen period. */
export async function getTypeSummary(orderBy: "lastYear" | "total" = "lastYear"): Promise<TypeSummary[]> {
  const rows = await summaryRows();
  return rows
    .map((row) => {
      const type = row.type ?? NO_TYPE;
      return {
        type,
        // A type LDA introduced after the groups were agreed stands as its own group until it is placed.
        group: row.group ?? type,
        stage: row.stage,
        wing: row.wing,
        total: row.total,
        lastYear: row.last_year,
        last30Days: row.last_30,
        unfinished: row.unfinished,
        unfinishedLastYear: row.unfinished_year,
        first: row.first ? new Date(row.first) : null,
        latest: row.latest ? new Date(row.latest) : null,
      };
    })
    .sort(bySize(orderBy, (row) => row.type));
}

/** Types that mean the same service, counted together, largest first by the chosen period. */
export async function getGroupSummary(orderBy: "lastYear" | "total" = "lastYear"): Promise<GroupSummary[]> {
  const groups = new Map<string, GroupSummary>();
  for (const row of await getTypeSummary()) {
    const group = groups.get(row.group);
    if (!group) {
      groups.set(row.group, { ...row, group: row.group, types: 1 });
      continue;
    }
    group.types++;
    group.total += row.total;
    group.lastYear += row.lastYear;
    group.last30Days += row.last30Days;
    group.unfinished += row.unfinished;
    group.unfinishedLastYear += row.unfinishedLastYear;
    if (row.first && (!group.first || row.first < group.first)) group.first = row.first;
    if (row.latest && (!group.latest || row.latest > group.latest)) group.latest = row.latest;
  }
  return [...groups.values()]
    .map(({ group, types, total, lastYear, last30Days, unfinished, unfinishedLastYear, first, latest }) => ({
      group, types, total, lastYear, last30Days, unfinished, unfinishedLastYear, first, latest,
    }))
    .sort(bySize(orderBy, (row) => row.group));
}

function monthRange(month?: string) {
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return undefined;
  const [year, m] = month.split("-").map(Number);
  return { gte: new Date(Date.UTC(year, m - 1, 1)), lt: new Date(Date.UTC(year, m, 1)) };
}

/** Prisma filter for the given types, narrowed by whichever of status, society and month are set. */
function whereFor(types: string[], { status, society, month }: TypeFilters, skip?: "status" | "society" | "month") {
  const named = types.filter((type) => type !== NO_TYPE);
  const where: Prisma.ApplicationWhereInput = types.includes(NO_TYPE)
    ? { OR: [{ type: null }, { type: "" }, ...(named.length ? [{ type: { in: named } }] : [])] }
    : { type: { in: named } };
  if (status && skip !== "status") where.status = status;
  if (society && skip !== "society") where.society = society;
  const range = skip === "month" ? undefined : monthRange(month);
  if (range) where.application_date = range;
  return where;
}

/**
 * Everything one group's or one type's page shows. Each breakdown ignores its own filter,
 * so the other statuses, societies or months stay visible to switch to.
 */
export async function getTypeView(filters: TypeFilters, requestedPage = 1, pageSize = 50) {
  const summary = await getTypeSummary("total");
  const members = filters.type
    ? summary.filter((row) => row.type === filters.type)
    : summary.filter((row) => row.group === filters.group);
  // A type the ten-minute summary has not seen yet can still be asked for by name.
  const types = members.length ? members.map((row) => row.type) : filters.type ? [filters.type] : [];
  if (types.length === 0) return null;

  const all = whereFor(types, {});
  const where = whereFor(types, filters);
  // The page is settled first, so a page past the end (an old link) shows the last page.
  const matchingCount = await prisma.application.count({ where });
  const { page, pages } = clampPage(requestedPage, pageSize, matchingCount);
  const since = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);

  const matching = matchingCount;
  const [total, lastYear, unfinished, range, statuses, societies, monthRows, typeRows, applications] = await Promise.all([
    prisma.application.count({ where: all }),
    prisma.application.count({ where: { AND: [all, { application_date: { gte: since } }] } }),
    prisma.application.count({ where: { AND: [all, { status: { in: UNFINISHED, mode: "insensitive" } }] } }),
    prisma.application.aggregate({ where: all, _min: { application_date: true }, _max: { application_date: true } }),
    prisma.application.groupBy({
      by: ["status"],
      where: whereFor(types, filters, "status"),
      _count: { _all: true },
      orderBy: { _count: { status: "desc" } },
      take: 12,
    }),
    prisma.application.groupBy({
      by: ["society"],
      where: whereFor(types, filters, "society"),
      _count: { _all: true },
      orderBy: { _count: { society: "desc" } },
      take: 12,
    }),
    prisma.application.groupBy({
      by: ["application_date"],
      where: { AND: [whereFor(types, filters, "month"), { application_date: { not: null, lte: new Date() } }] },
      _count: { _all: true },
    }),
    // How the group's applications divide between its types, under the same narrowing.
    filters.type
      ? Promise.resolve([])
      : prisma.application.groupBy({ by: ["type"], where, _count: { _all: true } }),
    prisma.application.findMany({
      where,
      orderBy: [{ application_date: { sort: "desc", nulls: "last" } }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        application_number: true,
        application_date: true,
        type: true,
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

  const inFilter = new Map<string, number>();
  for (const row of typeRows) {
    const type = row.type?.trim() || NO_TYPE;
    inFilter.set(type, (inFilter.get(type) ?? 0) + row._count._all);
  }

  return {
    page,
    pages,
    total,
    matching,
    lastYear,
    unfinished,
    first: range._min.application_date,
    latest: range._max.application_date,
    statuses: statuses.map((row) => ({ status: row.status, count: row._count._all })),
    societies: societies.map((row) => ({ society: row.society, count: row._count._all })),
    months,
    /** The types this page covers: one for a type page, every member for a group page. */
    members: members.map((row) => ({ ...row, matching: inFilter.get(row.type) ?? 0 })),
    applications,
  };
}
