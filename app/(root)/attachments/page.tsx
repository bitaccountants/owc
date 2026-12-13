import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import StatusBadge from "@/components/status-badge";
import SetupNotice from "@/components/setup-notice";
import { ATTACHMENTS_PAGE_SIZE, formatBytes, listAttachments } from "@/lib/attachments";

export const dynamic = "force-dynamic";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const number = new Intl.NumberFormat("en-GB");

export default async function AttachmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ application?: string; page?: string }>;
}) {
  const { application, page: pageParam } = await searchParams;
  const applicationNumber = application && /^\d{1,10}$/.test(application) ? Number(application) : undefined;
  const requested = Math.max(1, Math.floor(Number(pageParam) || 1));
  let data = await listAttachments(ATTACHMENTS_PAGE_SIZE, applicationNumber, requested);
  const pages = Math.max(1, Math.ceil(data.matching / ATTACHMENTS_PAGE_SIZE));
  // A page past the end (an old link, a typed number) shows the last page instead of an empty list.
  const page = Math.min(requested, pages);
  if (page !== requested) data = await listAttachments(ATTACHMENTS_PAGE_SIZE, applicationNumber, page);
  const href = (target: number) => {
    const query = new URLSearchParams();
    if (applicationNumber) query.set("application", String(applicationNumber));
    if (target > 1) query.set("page", String(target));
    const text = query.toString();
    return text ? `/attachments?${text}` : "/attachments";
  };
  // First, last and the pages around the current one, with gaps marked.
  const shown = [...new Set([1, page - 2, page - 1, page, page + 1, page + 2, pages])]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  const first = data.matching ? (page - 1) * ATTACHMENTS_PAGE_SIZE + 1 : 0;
  const last = Math.min(page * ATTACHMENTS_PAGE_SIZE, data.matching);
  const pager =
    pages > 1 ? (
      <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">
          {number.format(first)}–{number.format(last)} of {number.format(data.matching)}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {page > 1 && (
            <Link href={href(page - 1)} className="rounded-md border px-3 py-1.5 hover:bg-secondary">
              Previous
            </Link>
          )}
          {shown.map((n, index) => (
            <span key={n} className="flex items-center gap-1">
              {index > 0 && n - shown[index - 1] > 1 && <span className="px-1 text-muted-foreground">…</span>}
              <Link
                href={href(n)}
                aria-current={n === page ? "page" : undefined}
                className={
                  n === page
                    ? "rounded-md border border-primary px-3 py-1.5 font-medium text-primary"
                    : "rounded-md border px-3 py-1.5 tabular-nums hover:bg-secondary"
                }
              >
                {number.format(n)}
              </Link>
            </span>
          ))}
          {page < pages && (
            <Link href={href(page + 1)} className="rounded-md border px-3 py-1.5 hover:bg-secondary">
              Next
            </Link>
          )}
        </div>
      </nav>
    ) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Attachments</h1>
        <p className="text-sm text-muted-foreground">
          {number.format(data.items)} catalogued · {number.format(data.storedCount)} archived ·{" "}
          {formatBytes(data.storedBytes)}
        </p>
      </div>

      {!data.ready && <SetupNotice />}

      <form className="flex gap-2" action="/attachments">
        <label htmlFor="application" className="sr-only">Application number</label>
        <input
          id="application"
          name="application"
          inputMode="numeric"
          defaultValue={applicationNumber ?? ""}
          placeholder="Filter by application number"
          className="h-10 w-64 rounded-md border bg-transparent px-3 text-sm"
        />
        <button type="submit" className="h-10 rounded-md border px-4 text-sm hover:bg-secondary">Filter</button>
        {applicationNumber && (
          <Link href="/attachments" className="self-center text-sm text-muted-foreground hover:text-foreground">Clear</Link>
        )}
      </form>

      {pager}

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>File</TableHead>
              <TableHead>Application</TableHead>
              <TableHead className="text-right">Size</TableHead>
              <TableHead>Source date</TableHead>
              <TableHead>Archived</TableHead>
              <TableHead>Watermark</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.versions.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                  No attachments found.
                </TableCell>
              </TableRow>
            )}
            {data.versions.map((version) => (
              <TableRow key={version.id}>
                <TableCell className="font-mono text-xs">{version.item.name}</TableCell>
                <TableCell className="font-mono">
                  {version.application_number ? (
                    <Link href={`/applications/${version.application_number}`} className="text-primary">
                      {version.application_number}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">Unlinked</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatBytes(Number(version.bytes))}</TableCell>
                <TableCell>{version.item.source_modified}</TableCell>
                <TableCell>{dateTime.format(version.created_at)}</TableCell>
                <TableCell><StatusBadge status={version.scan_status === "matched" ? "succeeded" : version.scan_status} /></TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  {version.storage_ref ? (
                    <>
                      <a href={`/api/attachments/${version.id}`} target="_blank" rel="noreferrer" className="text-primary">Open</a>
                      <a href={`/api/attachments/${version.id}?download`} className="ml-4 text-muted-foreground hover:text-foreground">Download</a>
                    </>
                  ) : (
                    <a href={version.item.source_url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground">
                      Source link
                    </a>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {pager}
    </div>
  );
}
