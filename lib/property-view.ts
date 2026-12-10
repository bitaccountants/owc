import prisma from "@/lib/prisma";
import type { ApplicationDocument } from "@/lib/application-view";
import { identityHref } from "@/lib/identity-links";

/** Most applications listed for one property; real properties have far fewer. */
export const PROPERTY_LIMIT = 300;

const UNFINISHED = ["pending", "in process"];

/**
 * Everything the property page shows: every application made for one property (same society,
 * block and number, ignoring case and surrounding spaces), newest first, and the archived
 * documents whose watermark carries one of those application numbers.
 */
export async function getPropertyView(parts: { number: string; block: string; society: string }) {
  const society = parts.society.trim().toLowerCase();
  const block = parts.block.trim().toLowerCase();
  const number = parts.number.trim().toLowerCase();

  // These expressions match the application_property_idx index.
  const matches = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM application
    WHERE lower(btrim(coalesce(society, ''))) = ${society}
      AND lower(btrim(coalesce(block, ''))) = ${block}
      AND lower(btrim(coalesce(property_number, ''))) = ${number}`;
  const total = matches.length;
  if (total === 0) return { total, applications: [], documents: [], applicants: [], unfinished: 0 };

  const applications = await prisma.application.findMany({
    where: { id: { in: matches.map((row) => row.id) } },
    orderBy: [{ application_date: { sort: "desc", nulls: "last" } }, { id: "desc" }],
    take: PROPERTY_LIMIT,
  });

  const numbers = applications.map((row) => row.application_number).filter((n): n is number => n !== null);
  const versions = numbers.length
    ? await prisma.attachmentVersion.findMany({
        where: { application_number: { in: numbers }, storage_ref: { not: null } },
        include: { item: true },
        orderBy: [{ application_number: "desc" }, { created_at: "desc" }],
      })
    : [];
  const documents: ApplicationDocument[] = versions.map((version) => ({
    key: `archive-${version.id}`,
    name: version.item.name,
    source: "archive",
    href: `/api/attachments/${version.id}`,
    downloadHref: `/api/attachments/${version.id}?download`,
    relation: `Application ${version.application_number}`,
    bytes: Number(version.bytes),
    sourceDate: version.item.source_modified,
    previewable: (version.media_type ?? "").includes("pdf"),
  }));

  // People who applied for this property, most recent first, each named once.
  const applicants: { name: string; father: string | null; latest: Date | null; count: number; identity: string | null }[] = [];
  for (const row of applications) {
    const name = (row.full_name ?? "").trim();
    if (!name) continue;
    const known = applicants.find((person) => person.name.toLowerCase() === name.toLowerCase());
    if (known) {
      known.count++;
      known.identity ??= identityHref(row.identity_card);
    } else {
      applicants.push({
        name,
        father: row.father_name?.trim() || null,
        latest: row.application_date,
        count: 1,
        identity: identityHref(row.identity_card),
      });
    }
  }

  const unfinished = applications.filter((row) => UNFINISHED.includes((row.status ?? "").trim().toLowerCase())).length;
  return { total, applications, documents, applicants, unfinished };
}
