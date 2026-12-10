import Link from "next/link";
import { notFound } from "next/navigation";
import ApplicationDocuments from "@/components/application-documents";
import { formatIdentity, identityDigits } from "@/lib/identity-links";
import { getIdentityView, IDENTITY_LIMIT } from "@/lib/identity-view";
import { propertyHref } from "@/lib/property-links";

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

export default async function IdentityPage({ params }: { params: Promise<{ card: string }> }) {
  const { card } = await params;
  const digits = identityDigits(decodeURIComponent(card));
  if (!digits) notFound();

  const { total, applications, properties, names, documents, unfinished } = await getIdentityView(digits);
  if (total === 0) notFound();

  const dated = applications.filter((row) => row.application_date);
  const first = dated.at(-1)?.application_date;
  const last = dated[0]?.application_date;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/applications" className="text-sm text-muted-foreground hover:text-foreground">
        ← All applications
      </Link>

      <div className="flex flex-col gap-1.5">
        <h1 className="font-mono text-2xl font-semibold tracking-tight">{formatIdentity(digits)}</h1>
        <p className="text-sm text-muted-foreground">
          {names.length
            ? `Identity card of ${names[0].name}${names[0].father ? `, father or husband ${names[0].father}` : ""}.`
            : "No name is recorded with this identity card."}{" "}
          Every application made under this card, and the properties they concern.
        </p>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
        <Tile label="Applications" value={String(total)} note={unfinished ? `${unfinished} not yet decided` : "all decided"} />
        <Tile label="Properties" value={String(properties.length)} />
        <Tile label="First application" value={date(first)} />
        <Tile label="Latest application" value={date(last)} note={applications[0]?.status ?? undefined} />
      </div>

      {total > applications.length && (
        <p className="rounded-lg border border-amber-700 px-4 py-3 text-sm text-amber-200">
          Showing the newest {IDENTITY_LIMIT} of {total} applications; the properties, names and documents below cover
          those {IDENTITY_LIMIT} only. So many applications under one card usually means an agent&apos;s card or a
          number typed as a placeholder.
        </p>
      )}

      {names.length > 1 && (
        <section className="flex flex-col gap-3">
          <h2 className="font-semibold">
            Names recorded with this card <span className="font-normal text-muted-foreground">({names.length})</span>
          </h2>
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2 text-sm">
            {names.map((person) => (
              <li key={person.name.toLowerCase()} className="rounded-lg border px-3 py-2.5">
                <div className="break-words">{person.name}</div>
                <div className="text-xs text-muted-foreground">
                  {[
                    person.father ? `Father or husband: ${person.father}` : null,
                    `${person.count} ${person.count === 1 ? "application" : "applications"}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">
          Properties <span className="font-normal text-muted-foreground">({properties.length})</span>
        </h2>
        {properties.length === 0 ? (
          <p className="rounded-lg border px-4 py-6 text-center text-sm text-muted-foreground">
            No property details are recorded on these applications.
          </p>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-2 text-sm">
            {properties.map((property) => (
              <li key={property.key} className="rounded-lg border px-3 py-2.5">
                {property.href ? (
                  <Link href={property.href} className="break-words underline underline-offset-4">
                    {property.title}
                  </Link>
                ) : (
                  <div className="break-words">{property.title}</div>
                )}
                <div className="text-xs text-muted-foreground">
                  {[
                    `${property.count} ${property.count === 1 ? "application" : "applications"} under this card`,
                    property.first && property.latest && property.first.getTime() !== property.latest.getTime()
                      ? `${date(property.first)} to ${date(property.latest)}`
                      : property.latest
                        ? date(property.latest)
                        : null,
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
          Applications <span className="font-normal text-muted-foreground">({total})</span>
        </h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="px-3 py-2 font-medium">Application</th>
                <th className="px-3 py-2 font-medium">Applied</th>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 font-medium">Property</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Decided or issued</th>
              </tr>
            </thead>
            <tbody>
              {applications.map((row) => {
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
                    <td className="px-3 py-2">{row.type ?? "—"}</td>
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
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">
          Documents <span className="font-normal text-muted-foreground">({documents.length})</span>
        </h2>
        <ApplicationDocuments
          documents={documents}
          emptyText="No archived documents are linked to these applications yet. Letters on LDA's website are listed on each application's page."
        />
      </section>
    </div>
  );
}
