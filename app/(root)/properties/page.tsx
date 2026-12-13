import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { notFound } from "next/navigation";
import ApplicationDocuments from "@/components/application-documents";
import TablePager from "@/components/table-pager";
import { Button } from "@/components/ui/button";
import { clampPage, readPaging } from "@/lib/paging";
import { propertyTitle } from "@/lib/property-links";
import { getPropertyView, PROPERTY_LIMIT } from "@/lib/property-view";

export const dynamic = "force-dynamic";

const dateOnly = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const date = (value?: Date | null) => (value ? dateOnly.format(value) : "—");

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold tracking-tight">{value}</div>
      {note && <div className="mt-0.5 text-xs text-muted-foreground">{note}</div>}
    </div>
  );
}

type Search = {
  society?: string | string[];
  block?: string | string[];
  number?: string | string[];
  page?: string | string[];
  size?: string | string[];
};
const one = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function PropertyPage({ searchParams }: { searchParams: Promise<Search> }) {
  const query = await searchParams;
  const parts = {
    society: one(query.society).trim(),
    block: one(query.block).trim(),
    number: one(query.number).trim(),
  };
  // A property is named by its society and plot number; the block is optional.
  if (!parts.society || !parts.number) notFound();

  const { total, applications, documents, applicants, unfinished } = await getPropertyView(parts);
  if (total === 0) notFound();
  const { page: requested, pageSize } = readPaging(query);
  const { page, pages } = clampPage(requested, pageSize, applications.length);

  // Show the wording stored on the newest application rather than what the address bar carried.
  const newest = applications[0];
  const dated = applications.filter((row) => row.application_date);
  const first = dated.at(-1)?.application_date;
  const last = dated[0]?.application_date;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/applications" className="text-sm text-muted-foreground hover:text-foreground">
        ← All applications
      </Link>

      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight break-words">{propertyTitle(newest)}</h1>
        <p className="text-sm text-muted-foreground">
          Every application made for this property, matched by society, block and plot number.
        </p>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
        <Tile
          label="Applications"
          value={String(total)}
          note={unfinished ? `${unfinished} not yet decided` : "all decided"}
        />
        <Tile label="First application" value={date(first)} />
        <Tile label="Latest application" value={date(last)} note={newest.status ?? undefined} />
        <Tile label="Documents in our archive" value={String(documents.length)} />
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">
          Applications <span className="font-normal text-muted-foreground">({total})</span>
        </h2>
        {total > applications.length && (
          <p className="rounded-lg border border-amber-700 px-4 py-3 text-sm text-amber-200">
            Showing the newest {PROPERTY_LIMIT} of {total}. So many applications usually means this is a whole scheme
            recorded without plot details rather than one property.
          </p>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Application</TableHead>
              <TableHead>Applied</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Applicant</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Decided or issued</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {applications.slice((page - 1) * pageSize, page * pageSize).map((row) => (
              <TableRow key={row.id} className="align-top">
                <TableCell>
                  {row.application_number ? (
                    <Button variant="outline" asChild>
                      <Link href={`/applications/${row.application_number}`}>{row.application_number}</Link>
                    </Button>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap">{date(row.application_date)}</TableCell>
                <TableCell>{row.type ?? "—"}</TableCell>
                <TableCell>{row.full_name ?? "—"}</TableCell>
                <TableCell>{row.status ?? "—"}</TableCell>
                <TableCell className="whitespace-nowrap">{date(row.issued_date)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager page={page} pages={pages} total={applications.length} pageSize={pageSize} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">
          Applicants <span className="font-normal text-muted-foreground">({applicants.length})</span>
        </h2>
        {applicants.length === 0 ? (
          <p className="rounded-lg border px-4 py-6 text-center text-sm text-muted-foreground">
            No applicant names are recorded for this property.
          </p>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2 text-sm">
            {applicants.map((person) => (
              <li key={person.name.toLowerCase()} className="rounded-lg border px-3 py-2.5">
                {person.identity ? (
                  <Link
                    href={person.identity}
                    className="break-words underline underline-offset-4"
                    title="All applications under this person's identity card"
                  >
                    {person.name}
                  </Link>
                ) : (
                  <div className="break-words">{person.name}</div>
                )}
                <div className="text-xs text-muted-foreground">
                  {[
                    person.father ? `Father or husband: ${person.father}` : null,
                    `${person.count} ${person.count === 1 ? "application" : "applications"}`,
                    person.latest ? `latest ${date(person.latest)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">
          Documents <span className="font-normal text-muted-foreground">({documents.length})</span>
        </h2>
        <ApplicationDocuments
          documents={documents}
          emptyText="No archived documents are linked to this property's applications yet. Letters on LDA's website are listed on each application's page."
        />
      </section>
    </div>
  );
}
