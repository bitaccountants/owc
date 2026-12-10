import prisma from "@/lib/prisma";
import type { ApplicationDocument } from "@/lib/application-view";
import { propertyHref, propertyTitle } from "@/lib/property-links";

/** Most applications listed for one card; a card with more is usually an agent's or a placeholder. */
export const IDENTITY_LIMIT = 300;

const UNFINISHED = ["pending", "in process"];

/**
 * Everything the identity card page shows: every application made under one card (matched by
 * its 13 digits), newest first, the properties those applications concern, the names the card
 * was recorded under, and the archived documents of those applications.
 */
export async function getIdentityView(digits: string) {
  // This expression matches the application_identity_idx index.
  const matches = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM application WHERE regexp_replace(identity_card, '[^0-9]', '', 'g') = ${digits}`;
  const total = matches.length;
  if (total === 0) return { total, applications: [], properties: [], names: [], documents: [], unfinished: 0 };

  const applications = await prisma.application.findMany({
    where: { id: { in: matches.map((row) => row.id) } },
    orderBy: [{ application_date: { sort: "desc", nulls: "last" } }, { id: "desc" }],
    take: IDENTITY_LIMIT,
  });

  // Properties, most recently applied for first; the same plot written in another case counts once.
  const properties: { key: string; title: string; href: string | null; count: number; first: Date | null; latest: Date | null }[] = [];
  // Names the card was recorded under, most recent first.
  const names: { name: string; father: string | null; count: number }[] = [];
  for (const row of applications) {
    const key = [row.society, row.block, row.property_number].map((part) => (part ?? "").trim().toLowerCase()).join("|");
    const title = propertyTitle(row);
    if (title) {
      const known = properties.find((property) => property.key === key);
      if (known) {
        known.count++;
        if (row.application_date && (!known.first || row.application_date < known.first)) known.first = row.application_date;
      } else {
        properties.push({ key, title, href: propertyHref(row), count: 1, first: row.application_date, latest: row.application_date });
      }
    }
    const name = (row.full_name ?? "").trim();
    if (name) {
      const known = names.find((person) => person.name.toLowerCase() === name.toLowerCase());
      if (known) known.count++;
      else names.push({ name, father: row.father_name?.trim() || null, count: 1 });
    }
  }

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

  const unfinished = applications.filter((row) => UNFINISHED.includes((row.status ?? "").trim().toLowerCase())).length;
  return { total, applications, properties, names, documents, unfinished };
}
