import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import ApplicationDocuments from "@/components/application-documents";
import FetchOneApplication from "@/components/fetch-one-application";
import { getApplicationView } from "@/lib/application-view";
import { identityHref } from "@/lib/identity-links";
import { ldaStatusUrl } from "@/lib/lda-links";
import { propertyHref } from "@/lib/property-links";

export const dynamic = "force-dynamic";

const dateOnly = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function Field({ label, value, mono, href }: { label: string; value?: string | null; mono?: boolean; href?: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={mono ? "font-mono break-all" : "break-words"}>
        {value && href ? (
          <Link href={href} className="underline underline-offset-4">
            {value}
          </Link>
        ) : (
          value || "—"
        )}
      </dd>
    </div>
  );
}

export default async function ApplicationPage({ params }: { params: Promise<{ number: string }> }) {
  const { number: raw } = await params;
  if (!/^\d{6,10}$/.test(raw)) notFound();
  const applicationNumber = Number(raw);
  const { application, documents, openErrors } = await getApplicationView(applicationNumber);
  // A number we know nothing about at all is not a page.
  if (!application && documents.length === 0 && openErrors.length === 0) notFound();

  const date = (value?: Date | null) => (value ? dateOnly.format(value) : null);
  const property = application ? propertyHref(application) : null;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/applications" className="text-sm text-muted-foreground hover:text-foreground">
        ← All applications
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h1 className="font-mono text-2xl font-semibold tracking-tight">{applicationNumber}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {application?.type && <span>{application.type}</span>}
            {application?.status && (
              <span className="rounded-full border px-2.5 py-0.5 text-xs text-foreground">{application.status}</span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <FetchOneApplication
            applicationNumber={applicationNumber}
            label={application ? "Refresh from LDA" : "Fetch from LDA"}
            refresh={Boolean(application)}
          />
          <Button variant="outline" asChild>
            <a href={ldaStatusUrl(applicationNumber)} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="h-4 w-4" />
              Open on LDA
            </a>
          </Button>
        </div>
      </div>

      {openErrors.map((error) => (
        <p key={error.id} className="rounded-lg border border-red-900 px-4 py-3 text-sm text-red-200">
          The last attempt to fetch this application failed: {error.reason}
          {error.detail ? ` (${error.detail})` : ""}.
        </p>
      ))}

      {application ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Details</h2>
            {property && (
              <Link href={property} className="text-sm underline underline-offset-4">
                All applications for this property →
              </Link>
            )}
          </div>
          <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-6 gap-y-4 rounded-lg border p-4 text-sm">
            <Field label="Applicant" value={application.full_name} />
            <Field label="Father or husband" value={application.father_name} />
            <Field label="Identity card" value={application.identity_card} mono href={identityHref(application.identity_card)} />
            <Field label="Property number" value={application.property_number} />
            <Field label="Block" value={application.block} />
            <Field label="Society" value={application.society} />
            <Field label="Applied" value={date(application.application_date)} />
            <Field label="Due" value={date(application.due_date)} />
            <Field label="Decided or issued" value={date(application.issued_date)} />
            <Field label="Added to this system" value={application.created_at ? dateTime.format(application.created_at) : null} />
          </dl>
          {application.comments && (
            <div className="rounded-lg border p-4 text-sm">
              <div className="mb-1 text-xs text-muted-foreground">Comments</div>
              <p className="whitespace-pre-wrap break-words">{application.comments}</p>
            </div>
          )}
        </section>
      ) : (
        <p className="rounded-lg border border-amber-700 px-4 py-3 text-sm text-amber-200">
          This application&apos;s details have not been fetched yet. Its documents below were linked by the number in
          their watermark. Use Fetch from LDA to request the details.
        </p>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">
          Documents <span className="font-normal text-muted-foreground">({documents.length})</span>
        </h2>
        <ApplicationDocuments documents={documents} />
      </section>
    </div>
  );
}
