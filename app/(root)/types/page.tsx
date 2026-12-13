import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { notFound } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import BarList from "@/components/bar-list";
import MonthChart from "@/components/month-chart";
import { cn } from "@/lib/utils";
import { getGroupSummary, getTypeSummary, getTypeView, typeHref, type TypeFilters } from "@/lib/application-types";
import { propertyHref } from "@/lib/property-links";
import { clampPage, readPaging } from "@/lib/paging";
import TablePager from "@/components/table-pager";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

const number = new Intl.NumberFormat("en-GB");
const dateOnly = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const date = (value?: Date | null) => (value ? dateOnly.format(value) : "—");
const monthName = (month: string) => {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1, 1)).toLocaleString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold tracking-tight tabular-nums">{value}</div>
      {note && <div className="mt-0.5 text-xs text-muted-foreground">{note}</div>}
    </div>
  );
}

type Search = Record<string, string | string[] | undefined>;
const one = (value?: string | string[]) => ((Array.isArray(value) ? value[0] : value) ?? "").trim();

type Sort = "lastYear" | "total";

function SortHeader({
  view,
  sort,
  column,
  label,
}: {
  view: "groups" | "types";
  sort: Sort;
  column: Sort;
  label: string;
}) {
  const query = new URLSearchParams();
  if (view === "types") query.set("view", "types");
  if (column === "total") query.set("sort", "total");
  const text = query.toString();
  return (
    <Link
      href={text ? `/types?${text}` : "/types"}
      className={cn("hover:text-foreground", sort === column && "text-foreground underline underline-offset-4")}
    >
      {label}
    </Link>
  );
}

function ViewSwitch({ view, groups, types }: { view: "groups" | "types"; groups: number; types: number }) {
  const tab = (target: "groups" | "types", label: string) => (
    <Link
      href={target === "groups" ? "/types" : "/types?view=types"}
      aria-current={view === target ? "page" : undefined}
      className={cn(
        "rounded-md px-3 py-1.5",
        view === target ? "bg-secondary font-medium text-primary" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex gap-1 text-sm">
      {tab("groups", `${number.format(groups)} groups`)}
      {tab("types", `${number.format(types)} types as LDA writes them`)}
    </div>
  );
}

/** The groups of types, or every type as LDA writes it, with counts. */
async function TypeLists({
  view,
  sort,
  requested,
  pageSize,
}: {
  view: "groups" | "types";
  sort: Sort;
  requested: number;
  pageSize: number;
}) {
  const [groups, types] = await Promise.all([getGroupSummary(sort), getTypeSummary(sort)]);
  const rows =
    view === "groups"
      ? groups.map((row) => ({
          ...row,
          key: row.group,
          href: typeHref({ group: row.group }),
          detail: `${row.types} ${row.types === 1 ? "type" : "types"}`,
        }))
      : types.map((row) => ({
          ...row,
          key: row.type,
          href: typeHref({ type: row.type }),
          detail: [row.group !== row.type ? row.group : null, row.stage, row.wing].filter(Boolean).join(" · "),
        }));
  const { page, pages } = clampPage(requested, pageSize, rows.length);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Application types</h1>
        <p className="text-sm text-muted-foreground">
          Types that mean the same service are counted together as a group. Choose one to see its months, statuses,
          societies and applications.
        </p>
      </div>
      <ViewSwitch view={view} groups={groups.length} types={types.length} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{view === "groups" ? "Group" : "Type"}</TableHead>
            <TableHead className="text-right">
              <SortHeader view={view} sort={sort} column="lastYear" label="Last 12 months" />
            </TableHead>
            <TableHead className="text-right">Last 30 days</TableHead>
            <TableHead className="text-right">
              <SortHeader view={view} sort={sort} column="total" label="All time" />
            </TableHead>
            <TableHead className="text-right">Not yet decided</TableHead>
            <TableHead>First</TableHead>
            <TableHead>Latest</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice((page - 1) * pageSize, page * pageSize).map((row) => (
            <TableRow key={row.key} className="align-top">
              <TableCell>
                <Link href={row.href} className="underline underline-offset-4">
                  {row.key}
                </Link>
                {row.detail && <div className="text-xs text-muted-foreground">{row.detail}</div>}
              </TableCell>
              <TableCell className="text-right tabular-nums">{number.format(row.lastYear)}</TableCell>
              <TableCell className="text-right tabular-nums">{number.format(row.last30Days)}</TableCell>
              <TableCell className="text-right tabular-nums">{number.format(row.total)}</TableCell>
              <TableCell className="text-right tabular-nums">
                {row.unfinished ? number.format(row.unfinished) : "—"}
              </TableCell>
              <TableCell className="whitespace-nowrap">{date(row.first)}</TableCell>
              <TableCell className="whitespace-nowrap">{date(row.latest)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <TablePager page={page} pages={pages} total={rows.length} pageSize={pageSize} />
    </div>
  );
}

export default async function TypesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const query = await searchParams;
  const type = one(query.type);
  const group = one(query.group);
  if (!type && !group) {
    return (
      <TypeLists
        view={one(query.view) === "types" ? "types" : "groups"}
        sort={one(query.sort) === "total" ? "total" : "lastYear"}
        {...(({ page, pageSize }) => ({ requested: page, pageSize }))(readPaging(query))}
      />
    );
  }

  const filters: TypeFilters = {
    ...(type ? { type } : { group }),
    status: one(query.status) || undefined,
    society: one(query.society) || undefined,
    month: /^\d{4}-(0[1-9]|1[0-2])$/.test(one(query.month)) ? one(query.month) : undefined,
  };
  const { page: requested, pageSize } = readPaging(query);
  const view = await getTypeView(filters, requested, pageSize);
  if (!view || view.total === 0) notFound();
  const title = type || group;
  const self = type ? { type } : { group };
  // A type page says which group it belongs to; a group page lists its types.
  const member = type ? view.members[0] : undefined;
  const parent = member && member.group !== member.type ? member.group : undefined;

  const narrowed = Boolean(filters.status || filters.society || filters.month);
  const chips = [
    filters.status && { label: `Status: ${filters.status}`, href: typeHref({ ...filters, status: undefined }) },
    filters.society && { label: `Society: ${filters.society}`, href: typeHref({ ...filters, society: undefined }) },
    filters.month && { label: `Month: ${monthName(filters.month)}`, href: typeHref({ ...filters, month: undefined }) },
  ].filter((chip): chip is { label: string; href: string } => Boolean(chip));

  return (
    <div className="flex flex-col gap-5">
      <Link
        href={parent ? typeHref({ group: parent }) : type ? "/types?view=types" : "/types"}
        className="text-sm text-muted-foreground hover:text-foreground"
      >
        ← {parent ?? (type ? "All types" : "All groups")}
      </Link>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
        <p className="text-sm text-muted-foreground">
          {type
            ? [
                parent ? `One of the types in ${parent}` : "A type as LDA writes it",
                member?.stage ? `stage: ${member.stage}` : null,
                member?.wing ? `wing: ${member.wing}` : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : `${number.format(view.members.length)} ${view.members.length === 1 ? "type" : "types"} that mean the same service, counted together.`}
        </p>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
        <Tile label="Applications, all time" value={number.format(view.total)} />
        <Tile label="Last 12 months" value={number.format(view.lastYear)} />
        <Tile label="Not yet decided" value={number.format(view.unfinished)} note="Pending or In Process" />
        <Tile label="Latest application" value={date(view.latest)} note={`first on ${date(view.first)}`} />
      </div>

      {narrowed && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Narrowed to</span>
          {chips.map((chip) => (
            <Link
              key={chip.label}
              href={chip.href}
              className="rounded-full border px-3 py-1 hover:bg-secondary"
              title="Remove"
            >
              {chip.label} ×
            </Link>
          ))}
          <Link href={typeHref(self)} className="text-primary">
            Clear all
          </Link>
        </div>
      )}

      {!type && view.members.length > 1 && (
        <Card>
          <CardHeader>
            <CardTitle>Types in this group</CardTitle>
          </CardHeader>
          <CardContent>
            <BarList
              rows={view.members
                .map((row) => ({
                  key: row.type,
                  label: row.type,
                  value: row.matching,
                  note: [row.stage, row.wing, row.latest ? `latest ${date(row.latest)}` : null]
                    .filter(Boolean)
                    .join(" · "),
                  href: typeHref({ type: row.type }),
                }))
                .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>By month</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {view.months.length ? (
            <>
              <MonthChart data={view.months} />
              <div className="flex flex-wrap gap-1.5 text-xs">
                {view.months.slice(-12).map(({ month, count }) => (
                  <Link
                    key={month}
                    href={typeHref({ ...filters, month: filters.month === month ? undefined : month })}
                    className={cn(
                      "rounded-full border px-2.5 py-1 hover:bg-secondary",
                      filters.month === month && "border-primary text-primary",
                    )}
                  >
                    {monthName(month)} · {number.format(count)}
                  </Link>
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No dated applications to chart.</p>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-stretch gap-4">
        <Card className="min-w-0 flex-[1_1_340px]">
          <CardHeader>
            <CardTitle>By status</CardTitle>
          </CardHeader>
          <CardContent>
            <BarList
              rows={view.statuses.map(({ status, count }) => ({
                key: status ?? "",
                label: status?.trim() || "(no status)",
                value: count,
                href: status
                  ? typeHref({ ...filters, status: filters.status === status ? undefined : status })
                  : undefined,
                active: Boolean(status) && filters.status === status,
              }))}
            />
          </CardContent>
        </Card>
        <Card className="min-w-0 flex-[1_1_340px]">
          <CardHeader>
            <CardTitle>Top societies</CardTitle>
          </CardHeader>
          <CardContent>
            <BarList
              rows={view.societies.map(({ society, count }) => ({
                key: society ?? "",
                label: society?.trim() || "(no society)",
                value: count,
                href: society
                  ? typeHref({ ...filters, society: filters.society === society ? undefined : society })
                  : undefined,
                active: Boolean(society) && filters.society === society,
              }))}
            />
          </CardContent>
        </Card>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">
          Applications{" "}
          <span className="font-normal text-muted-foreground">
            ({number.format(view.matching)}
            {narrowed ? ` of ${number.format(view.total)}` : ""})
          </span>
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Application</TableHead>
              <TableHead>Applied</TableHead>
              {!type && <TableHead>Type</TableHead>}
              <TableHead>Applicant</TableHead>
              <TableHead>Property</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Decided or issued</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.applications.length === 0 && (
              <TableRow>
                <TableCell colSpan={type ? 6 : 7} className="py-8 text-center">
                  No applications match.
                </TableCell>
              </TableRow>
            )}
            {view.applications.map((row) => {
              const property = propertyHref(row);
              const place = [row.property_number, row.block, row.society]
                .map((part) => part?.trim())
                .filter(Boolean)
                .join(", ");
              return (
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
                  {!type && <TableCell>{row.type ?? "—"}</TableCell>}
                  <TableCell>{row.full_name ?? "—"}</TableCell>
                  <TableCell>
                    {property ? (
                      <Link href={property} className="hover:underline">
                        {place}
                      </Link>
                    ) : (
                      place || "—"
                    )}
                  </TableCell>
                  <TableCell>{row.status ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{date(row.issued_date)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <TablePager page={view.page} pages={view.pages} total={view.matching} pageSize={pageSize} />
      </section>
    </div>
  );
}
