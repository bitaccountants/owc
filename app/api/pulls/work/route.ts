// Tells the applications worker what to fetch, so it never needs database access.
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { isWorker } from "@/lib/pull-auth";
import { getCompleteMonths } from "@/lib/settings";

const UNFINISHED_STATUSES = ["Pending", "In Process"];

/** YYMM prefixes for the current month and the `back` months before it. */
function monthPrefixes(back: number) {
  const now = new Date();
  const prefixes: number[] = [];
  for (let i = back; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    prefixes.push((d.getUTCFullYear() % 100) * 100 + d.getUTCMonth() + 1);
  }
  return prefixes;
}

export async function GET(request: NextRequest) {
  if (!isWorker(request)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }
  const mode = request.nextUrl.searchParams.get("mode") ?? "pull";

  // Update mode: unfinished applications past their due date, longest-unchecked first.
  // This is update.py's selection, widened to the new site's "In Process" wording.
  if (mode === "update") {
    const limit = Math.min(Math.max(Number(request.nextUrl.searchParams.get("limit")) || 25000, 1), 100000);
    const pending = await prisma.application.findMany({
      where: {
        status: { in: UNFINISHED_STATUSES, mode: "insensitive" },
        due_date: { lt: new Date(), gt: new Date("2021-01-01") },
        application_number: { not: null },
      },
      orderBy: [{ checked_at: { sort: "asc", nulls: "first" } }, { application_number: "asc" }],
      select: { application_number: true },
      take: limit,
    });
    return NextResponse.json({ update: pending.map((row) => row.application_number), retry: [], months: [] });
  }

  // Retry targets: application numbers queued from the Errors page.
  const queued = await prisma.pullError.findMany({
    where: { worker: "applications", status: "queued" },
    select: { target: true },
    take: 5000,
  });
  const retry = queued.map((e) => Number(e.target)).filter(Number.isInteger);

  // Months to scan: the ones asked for, or the current and previous month for a normal pull.
  // The worker gets the numbers already stored, so it only requests the missing ones.
  const asked = (request.nextUrl.searchParams.get("months") ?? "")
    .split(",")
    .map(Number)
    .filter((m) => Number.isInteger(m) && m >= 1001 && m <= 9912 && m % 100 >= 1 && m % 100 <= 12)
    .slice(0, 60);
  const months = [];
  // "recheck=1" makes the worker search for the end of every month again.
  const complete = request.nextUrl.searchParams.get("recheck") === "1" ? [] : await getCompleteMonths();
  if (mode !== "retry") {
    for (const prefix of asked.length ? asked : monthPrefixes(1)) {
      const first = prefix * 100000 + 1;
      const last = prefix * 100000 + 99999;
      const stored = await prisma.application.findMany({
        where: { application_number: { gte: first, lte: last } },
        select: { application_number: true },
      });
      const newest = await prisma.application.aggregate({
        _max: { application_date: true },
        where: { application_number: { gte: first, lte: last } },
      });
      months.push({
        prefix,
        first,
        last,
        existing: stored.map((row) => row.application_number),
        // Lets the worker judge whether a month really ended where the numbers stop.
        latest: newest._max.application_date?.toISOString() ?? null,
        // The end of this month was confirmed on an earlier run; only gaps need requesting.
        complete: complete.includes(prefix),
      });
    }
  }
  return NextResponse.json({ retry, months });
}
