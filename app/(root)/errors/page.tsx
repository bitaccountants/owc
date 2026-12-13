import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import StatusBadge from "@/components/status-badge";
import SetupNotice from "@/components/setup-notice";
import { RetryButton } from "@/components/pull-buttons";
import TablePager from "@/components/table-pager";
import { readPaging } from "@/lib/paging";
import { WORKER_LABEL, getErrorsPage } from "@/lib/pulls";

export const dynamic = "force-dynamic";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export default async function ErrorsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; size?: string }>;
}) {
  const { page, pageSize } = readPaging(await searchParams);
  const result = await getErrorsPage(page, pageSize);
  const errors = { ready: result.ready, data: result.data.rows };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Errors</h1>
          <p className="text-sm text-muted-foreground">
            {result.data.open} open, {result.data.queued} queued for retry
          </p>
        </div>
        {result.data.open > 0 && <RetryButton size="default">Retry all open</RetryButton>}
      </div>

      {!errors.ready && <SetupNotice />}

      <div className="space-y-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Target</TableHead>
              <TableHead>Worker</TableHead>
              <TableHead>Reason</TableHead>
              <TableHead className="text-right">Attempts</TableHead>
              <TableHead>Last seen</TableHead>
              <TableHead>Run</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {errors.data.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                  No errors waiting.
                </TableCell>
              </TableRow>
            )}
            {errors.data.map((error) => (
              <TableRow key={error.id}>
                <TableCell className="max-w-[360px] truncate font-mono text-xs" title={error.target}>
                  {error.target}
                </TableCell>
                <TableCell>{WORKER_LABEL[error.worker] ?? error.worker}</TableCell>
                <TableCell title={error.detail ?? undefined}>{error.reason}</TableCell>
                <TableCell className="text-right tabular-nums">{error.attempts}</TableCell>
                <TableCell>{dateTime.format(error.updated_at)}</TableCell>
                <TableCell>
                  {error.run_id && (
                    <Link href={`/runs/${error.run_id}`} className="font-mono text-primary">
                      #{error.run_id}
                    </Link>
                  )}
                </TableCell>
                <TableCell>
                  <StatusBadge status={error.status} />
                </TableCell>
                <TableCell className="text-right">
                  {error.status === "open" && <RetryButton ids={[error.id]} />}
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
