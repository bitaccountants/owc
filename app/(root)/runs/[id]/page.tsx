import Link from "next/link";
import { notFound } from "next/navigation";
import StatusBadge from "@/components/status-badge";
import { RetryButton } from "@/components/pull-buttons";
import { WORKER_LABEL, formatDuration, getRun } from "@/lib/pulls";

export const dynamic = "force-dynamic";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium" });

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const { data: run } = await getRun(id);
  if (!run) notFound();
  const open = run.errors.filter((error) => error.status === "open");

  return (
    <div className="flex flex-col gap-5">
      <Link href="/runs" className="text-sm text-muted-foreground hover:text-foreground">← All runs</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            Run <span className="font-mono">#{run.id}</span> · {WORKER_LABEL[run.worker] ?? run.worker}
          </h1>
          <StatusBadge status={run.status} />
        </div>
        <div className="flex gap-2">
          {open.length > 0 && <RetryButton ids={open.map((error) => error.id)}>Retry {open.length} failed</RetryButton>}
          {run.external_url && (
            <a href={run.external_url} target="_blank" rel="noreferrer" className="text-sm text-primary self-center">
              Open on GitHub
            </a>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-4 rounded-lg border p-4 text-sm">
        <div><dt className="text-xs text-muted-foreground">Trigger</dt><dd className="capitalize">{run.trigger}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Started</dt><dd>{run.started_at ? dateTime.format(run.started_at) : "Not started"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Duration</dt><dd>{formatDuration(run.started_at, run.finished_at) || "—"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">New</dt><dd className="tabular-nums">{run.new_count}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Failed</dt><dd className="tabular-nums">{run.failed_count}</dd></div>
      </dl>

      {run.message && <p className="rounded-lg border border-red-900 px-4 py-3 text-sm text-red-200">{run.message}</p>}

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">Log</h2>
        <pre className="max-h-[60vh] overflow-auto rounded-lg border bg-sidebar p-4 font-mono text-xs leading-relaxed">
          {run.log || "No log output recorded for this run."}
        </pre>
      </section>
    </div>
  );
}
