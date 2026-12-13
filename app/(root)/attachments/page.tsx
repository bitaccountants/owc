import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import StatusBadge from "@/components/status-badge";
import SetupNotice from "@/components/setup-notice";
import TablePager from "@/components/table-pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatBytes, listAttachments } from "@/lib/attachments";
import { clampPage, readPaging } from "@/lib/paging";

export const dynamic = "force-dynamic";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const number = new Intl.NumberFormat("en-GB");

export default async function AttachmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ application?: string; page?: string; size?: string }>;
}) {
  const query = await searchParams;
  const { application } = query;
  const applicationNumber = application && /^\d{1,10}$/.test(application) ? Number(application) : undefined;
  const { page: requested, pageSize } = readPaging(query);
  let data = await listAttachments(pageSize, applicationNumber, requested);
  const { page, pages } = clampPage(requested, pageSize, data.matching);
  if (page !== requested) data = await listAttachments(pageSize, applicationNumber, page);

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

      <form className="flex flex-wrap items-end gap-2" action="/attachments">
        <label htmlFor="application" className="sr-only">
          Application number
        </label>
        <Input
          id="application"
          name="application"
          inputMode="numeric"
          defaultValue={applicationNumber ?? ""}
          placeholder="Application No"
          className="w-40"
        />
        <Button type="submit">Search</Button>
        {applicationNumber && (
          <Button variant="outline" asChild>
            <Link href="/attachments">Reset</Link>
          </Button>
        )}
      </form>

      <div className="space-y-4">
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
                <TableCell>
                  {version.application_number ? (
                    <Button variant="outline" asChild>
                      <Link href={`/applications/${version.application_number}`}>{version.application_number}</Link>
                    </Button>
                  ) : (
                    <span className="text-muted-foreground">Unlinked</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatBytes(Number(version.bytes))}</TableCell>
                <TableCell>{version.item.source_modified}</TableCell>
                <TableCell>{dateTime.format(version.created_at)}</TableCell>
                <TableCell>
                  <StatusBadge status={version.scan_status === "matched" ? "succeeded" : version.scan_status} />
                </TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  {version.storage_ref ? (
                    <>
                      <a
                        href={`/api/attachments/${version.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary"
                      >
                        Open
                      </a>
                      <a
                        href={`/api/attachments/${version.id}?download`}
                        className="ml-4 text-muted-foreground hover:text-foreground"
                      >
                        Download
                      </a>
                    </>
                  ) : (
                    <a
                      href={version.item.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      Source link
                    </a>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager page={page} pages={pages} total={data.matching} pageSize={pageSize} />
      </div>
    </div>
  );
}
