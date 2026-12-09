import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import BarList from "@/components/bar-list";
import MonthChart from "@/components/month-chart";
import { cn } from "@/lib/utils";
import {
  TYPE_PAGE_SIZE,
  getGroupSummary,
  getTypeSummary,
  getTypeView,
  typeHref,
  type TypeFilters,
} from "@/lib/application-types";
import { propertyHref } from "@/lib/property-links";

export const dynamic = "force-dynamic";

const number = new Intl.NumberFormat("en-GB");
const dateOnly = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const date = (value?: Date | null) => (value ? dateOnly.format(value) : "—");
const monthName = (month: string) => {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1, 1)).toLocaleString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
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

function SortHeader({ view, sort, column, label }: { view: "groups" | "types"; sort: Sort; column: Sort; label: string }) {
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
      className={cn("rounded-md px-3 py-1.5", view === target ? "bg-secondary font-medium text-primary" : "text-muted-foreground hover:text-foreground")}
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
async function TypeLists({ view, sort }: { view: "groups" | "types"; sort: Sort }) {
  const [groups, types] = await Promise.all([getGroupSummary(sort), getTypeSummary(sort)]);
  const rows =
    view === "groups"
      ? groups.map((row) => ({ ...row, key: row.group, href: typeHref({ group: row.group }), detail: `${row.types} ${row.types === 1 ? "type" : "types"}` }))
      : types.map((row) => ({
          ...row,
          key: row.type,
          href: typeHref({ type: row.type }),
          detail: [row.group !== row.type ? row.group : null, row.stage, row.wing].filter(Boolean).join(" · "),
        }));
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
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="px-3 py-2 font-medium">{view === "groups" ? "Group" : "Type"}</th>
              <th className="px-3 py-2 text-right font-medium">
                <SortHeader view={view} sort={sort} column="lastYear" label="Last 12 months" />
              </th>
              <th className="px-3 py-2 text-right font-medium">Last 30 days</th>
              <th className="px-3 py-2 text-right font-medium">
                <SortHeader view={view} sort={sort} column="total" label="All time" />
              </th>
              <th className="px-3 py-2 text-right font-medium">Not yet decided</th>
              <th className="px-3 py-2 font-medium">First</th>
              <th className="px-3 py-2 font-medium">Latest</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-b align-top last:border-b-0">
                <td className="px-3 py-2">
                  <Link href={row.href} className="underline underline-offset-4">
                    {row.key}
                  </Link>
                  {row.detail && <div className="text-xs text-muted-foreground">{row.detail}</div>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{number.format(row.lastYear)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{number.format(row.last30Days)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{number.format(row.total)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{row.unfinished ? number.format(row.unfinished) : "—"}</td>
                <td className="px-3 py-2 whitespace-nowrap">{date(row.first)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{date(row.latest)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
      />
    );
  }

  const filters: TypeFilters = {
    ...(type ? { type } : { group }),
    status: one(query.status) || undefined,
    society: one(query.society) || undefined,
    month: /^\d{4}-(0[1-9]|1[0-2])$/.test(one(query.month)) ? one(query.month) : undefined,
  };
  const page = Math.max(1, Math.min(Number(one(query.page)) || 1, 2000));
  const view = await getTypeView(filters, page);
  if (!view || view.total === 0) notFound();
  const title = type || group;
  const self = type ? { type } : { group };
  // A type page says which group it belongs to; a group page lists its types.
  const member = type ? view.members[0] : undefined;
  const parent = member && member.group !== member.type ? member.group : undefined;

  const pages = Math.max(1, Math.ceil(view.matching / TYPE_PAGE_SIZE));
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
            <Link key={chip.label} href={chip.href} className="rounded-full border px-3 py-1 hover:bg-secondary" title="Remove">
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
                  note: [row.stage, row.wing, row.latest ? `latest ${date(row.latest)}` : null].filter(Boolean).join(" · "),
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
                href: status ? typeHref({ ...filters, status: filters.status === status ? undefined : status }) : undefined,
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
                href: society ? typeHref({ ...filters, society: filters.society === society ? undefined : society }) : undefined,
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
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="px-3 py-2 font-medium">Application</th>
                <th className="px-3 py-2 font-medium">Applied</th>
                {!type && <th className="px-3 py-2 font-medium">Type</th>}
                <th className="px-3 py-2 font-medium">Applicant</th>
                <th className="px-3 py-2 font-medium">Property</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Decided or issued</th>
              </tr>
            </thead>
            <tbody>
              {view.applications.length === 0 && (
                <tr>
                  <td colSpan={type ? 6 : 7} className="px-3 py-8 text-center text-muted-foreground">
                    No applications match.
                  </td>
                </tr>
              )}
              {view.applications.map((row) => {
                const property = propertyHref(row);
                const place = [row.property_number, row.block, row.society].map((part) => part?.trim()).filter(Boolean).join(", ");
                return (
                  <tr key={row.id} className="border-b align-top last:border-b-0">
                    <td className="px-3 py-2 font-mono">
                      {row.application_number ? (
                        <Link href={`/applications/${row.application_number}`} className="underline underline-offset-4">
                          {row.application_number}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{date(row.application_date)}</td>
                    {!type && <td className="px-3 py-2">{row.type ?? "—"}</td>}
                    <td className="px-3 py-2">{row.full_name ?? "—"}</td>
                    <td className="px-3 py-2">
                      {property ? (
                        <Link href={property} className="hover:underline">
                          {place}
                        </Link>
                      ) : (
                        place || "—"
                      )}
                    </td>
                    <td className="px-3 py-2">{row.status ?? "—"}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{date(row.issued_date)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">
              Page {number.format(page)} of {number.format(pages)}
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link href={typeHref(filters, page - 1)} className="rounded-md border px-3 py-1.5 hover:bg-secondary">
                  Previous
                </Link>
              )}
              {page < pages && (
                <Link href={typeHref(filters, page + 1)} className="rounded-md border px-3 py-1.5 hover:bg-secondary">
                  Next
                </Link>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
