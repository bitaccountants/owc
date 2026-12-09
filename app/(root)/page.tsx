import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import BarList from "@/components/bar-list";
import MonthChart from "@/components/month-chart";
import StatusBadge from "@/components/status-badge";
import SetupNotice from "@/components/setup-notice";
import { RetryButton } from "@/components/pull-buttons";
import { getGroupSummary, typeHref } from "@/lib/application-types";
import { formatBytes, listAttachments } from "@/lib/attachments";
import {
  WORKER_LABEL,
  getApplicationStats,
  getApplicationsByMonth,
  getErrorSummary,
  getOpenErrors,
  getRuns,
} from "@/lib/pulls";

export const dynamic = "force-dynamic";

const number = new Intl.NumberFormat("en-GB");
const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const dateOnly = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Card className="gap-1.5 py-5">
      <CardContent className="flex flex-col gap-1.5 px-5">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-3xl font-semibold tabular-nums">{value}</div>
        <div className="text-sm text-muted-foreground">{note}</div>
      </CardContent>
    </Card>
  );
}

export default async function OverviewPage() {
  const [stats, months, runs, openErrors, summary, attachments, types] = await Promise.all([
    getApplicationStats(),
    getApplicationsByMonth(),
    getRuns(5),
    getOpenErrors(1000),
    getErrorSummary(),
    listAttachments(1),
    getGroupSummary("lastYear"),
  ]);
  const activeTypes = types.filter((row) => row.lastYear > 0);
  const lastRun = runs.data.find((run) => run.started_at);
  const openCount = openErrors.data.filter((error) => error.status === "open").length;
  const queuedCount = openErrors.data.length - openCount;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
        <div className="text-sm text-muted-foreground">
          {lastRun?.started_at ? `Last pull ${dateTime.format(lastRun.started_at)}` : "No pulls recorded yet"}
        </div>
      </div>

      {!runs.ready && <SetupNotice />}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-3.5">
        <Tile
          label="Applications in database"
          value={number.format(stats.total)}
          note={
            stats.latestApplicationDate
              ? `latest dated ${dateOnly.format(stats.latestApplicationDate)}`
              : "no application dates"
          }
        />
        <Tile label="Added in the last 30 days" value={number.format(stats.addedLast30Days)} note="by import date" />
        <Tile
          label="Errors awaiting retry"
          value={number.format(openCount)}
          note={
            queuedCount
              ? `${number.format(queuedCount)} more queued for retry`
              : openCount
                ? "see Needs attention"
                : "nothing waiting"
          }
        />
        <Tile
          label="Attachments archived"
          value={number.format(attachments.storedCount)}
          note={`${formatBytes(attachments.storedBytes)} in the private archive`}
        />
      </div>

      <div className="flex flex-wrap items-stretch gap-4">
        <Card className="min-w-0 flex-[3_1_560px]">
          <CardHeader>
            <CardTitle>Applications by month</CardTitle>
          </CardHeader>
          <CardContent>
            {months.length ? (
              <MonthChart data={months} />
            ) : (
              <p className="text-sm text-muted-foreground">No dated applications to chart.</p>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0 flex-[2_1_340px]">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Needs attention</CardTitle>
            {summary.data.length > 0 && <RetryButton>Retry all</RetryButton>}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {summary.data.length === 0 && (
              <p className="text-sm text-muted-foreground">No open errors.</p>
            )}
            {summary.data.slice(0, 4).map((group) => (
              <Link
                key={`${group.worker}-${group.reason}`}
                href="/errors"
                className="flex items-center justify-between gap-3 rounded-lg border border-red-900 px-3 py-2.5 hover:bg-secondary"
              >
                <div>
                  <div className="font-medium text-red-300">
                    {number.format(group._count._all)} × {group.reason}
                  </div>
                  <div className="text-xs text-muted-foreground">{WORKER_LABEL[group.worker] ?? group.worker}</div>
                </div>
                <span className="text-sm text-primary">Inspect</span>
              </Link>
            ))}

            <div className="mt-1 flex flex-col gap-2.5 border-t pt-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Recent runs</span>
                <Link href="/runs" className="text-primary">All runs</Link>
              </div>
              {runs.data.length === 0 && <p className="text-muted-foreground">No runs yet.</p>}
              {runs.data.map((run) => (
                <Link key={run.id} href={`/runs/${run.id}`} className="flex items-center justify-between gap-2 hover:text-primary">
                  <span>
                    <span className="font-mono">#{run.id}</span> {WORKER_LABEL[run.worker] ?? run.worker}
                    {run.new_count > 0 && ` · ${number.format(run.new_count)} new`}
                  </span>
                  <StatusBadge status={run.status} />
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-baseline justify-between gap-2">
          <CardTitle>Application types, last 12 months</CardTitle>
          <Link href="/types" className="text-sm text-primary">
            All {number.format(types.length)} groups
          </Link>
        </CardHeader>
        <CardContent>
          <BarList
            empty="No applications dated in the last 12 months."
            rows={activeTypes.slice(0, 12).map((row) => ({
              key: row.group,
              label: row.group,
              value: row.lastYear,
              note: row.unfinishedLastYear ? `${number.format(row.unfinishedLastYear)} not yet decided` : undefined,
              href: typeHref({ group: row.group }),
            }))}
          />
          {activeTypes.length > 12 && (
            <p className="mt-3 text-xs text-muted-foreground">
              Showing the 12 largest of {number.format(activeTypes.length)} groups used in the last 12 months. Types that
              mean the same service are counted together; choose a group to see its types, months, statuses and
              applications.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
