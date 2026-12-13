import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import StatusBadge from "@/components/status-badge";
import SetupNotice from "@/components/setup-notice";
import FetchApplicationsForm from "@/components/fetch-applications-form";
import LdaConnections from "@/components/lda-connections";
import { LDA_CONNECTIONS_MAX, getLdaConnections } from "@/lib/settings";
import { RunNowButton, UpdatePendingButton } from "@/components/pull-buttons";
import { cn } from "@/lib/utils";
import TablePager from "@/components/table-pager";
import { readPaging } from "@/lib/paging";
import { WORKERS, WORKER_LABEL, formatDuration, getRunsPage } from "@/lib/pulls";

export const dynamic = "force-dynamic";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const number = new Intl.NumberFormat("en-GB");

export default async function RunsPage({
  searchParams,
}: {
  searchParams: Promise<{ worker?: string; page?: string; size?: string }>;
}) {
  const query = await searchParams;
  const selected = WORKERS.find((w) => w === query.worker);
  const { page, pageSize } = readPaging(query);
  const [result, connections] = await Promise.all([getRunsPage(page, pageSize, selected), getLdaConnections()]);
  const runs = { ready: result.ready, data: result.data.rows };
  const filters = [{ href: "/runs", label: "All", active: !selected }].concat(
    WORKERS.map((w) => ({ href: `/runs?worker=${w}`, label: WORKER_LABEL[w], active: selected === w })),
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Runs</h1>
        <div className="flex flex-wrap gap-2">
          {WORKERS.map((w) => (
            <RunNowButton key={w} worker={w} variant="outline">
              Run {WORKER_LABEL[w].toLowerCase()}
            </RunNowButton>
          ))}
          <UpdatePendingButton />
        </div>
      </div>

      {!runs.ready && <SetupNotice />}

      <FetchApplicationsForm />

      <LdaConnections value={connections} max={LDA_CONNECTIONS_MAX} />

      <div className="flex gap-1.5 text-sm">
        {filters.map((filter) => (
          <Link
            key={filter.href}
            href={filter.href}
            className={cn(
              "rounded-md px-3 py-1.5 text-muted-foreground hover:text-foreground",
              filter.active && "bg-secondary text-foreground",
            )}
          >
            {filter.label}
          </Link>
        ))}
      </div>

      <div className="space-y-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Run</TableHead>
              <TableHead>Worker</TableHead>
              <TableHead>Trigger</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead className="text-right">New</TableHead>
              <TableHead className="text-right">Failed</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.data.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                  No runs yet. Start one with Run now.
                </TableCell>
              </TableRow>
            )}
            {runs.data.map((run) => (
              <TableRow key={run.id} className="tabular-nums">
                <TableCell className="font-mono">#{run.id}</TableCell>
                <TableCell>{WORKER_LABEL[run.worker] ?? run.worker}</TableCell>
                <TableCell className="capitalize">{run.trigger}</TableCell>
                <TableCell>{dateTime.format(run.started_at ?? run.created_at)}</TableCell>
                <TableCell>{formatDuration(run.started_at, run.finished_at)}</TableCell>
                <TableCell className="text-right">{number.format(run.new_count)}</TableCell>
                <TableCell className="text-right">{number.format(run.failed_count)}</TableCell>
                <TableCell>
                  <StatusBadge status={run.status} />
                </TableCell>
                <TableCell>
                  <Link href={`/runs/${run.id}`} className="text-primary">
                    View log
                  </Link>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager page={result.data.page} pages={result.data.pages} total={result.data.total} pageSize={pageSize} />
      </div>
    </div>
  );
}
