import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import StatusBadge from "@/components/status-badge";
import SetupNotice from "@/components/setup-notice";
import { formatBytes, listAttachments } from "@/lib/attachments";

export const dynamic = "force-dynamic";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const number = new Intl.NumberFormat("en-GB");

export default async function AttachmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ application?: string }>;
}) {
  const { application } = await searchParams;
  const applicationNumber = application && /^\d+$/.test(application) ? Number(application) : undefined;
  const data = await listAttachments(200, applicationNumber);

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
                    <Link href={`/attachments?application=${version.application_number}`} className="text-primary">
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
    </div>
  );
}
