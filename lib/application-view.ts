import prisma from "@/lib/prisma";
import { resolveLdaLink } from "@/lib/lda-links";

export type ApplicationDocument = {
  key: string;
  name: string;
  /** Where the document comes from: our archive, or LDA's website. */
  source: "archive" | "lda";
  /** Archive documents open through the site; LDA ones on LDA's website. */
  href?: string;
  downloadHref?: string;
  /** How the document is tied to this application. */
  relation: string;
  bytes?: number;
  sourceDate?: string | null;
  previewable: boolean;
};

/**
 * Everything the application page shows: the record, the archived files whose watermark
 * carries this number, and the letters LDA lists for it. A letter that is also in the
 * archive is shown once, from the archive.
 */
export async function getApplicationView(applicationNumber: number) {
  const [application, byWatermark, openErrors] = await Promise.all([
    prisma.application.findUnique({ where: { application_number: applicationNumber } }),
    prisma.attachmentVersion.findMany({
      where: { application_number: applicationNumber },
      include: { item: true },
      orderBy: { created_at: "desc" },
    }),
    prisma.pullError.findMany({
      where: { worker: "applications", target: String(applicationNumber), status: { in: ["open", "queued"] } },
    }),
  ]);

  const linkParts = (application?.link ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => ({ raw: part, resolved: resolveLdaLink(applicationNumber, part) }));

  // Letters are stored by LDA under the same relative paths the archive uses.
  const letterPaths = linkParts
    .map(({ resolved }) => resolved.href?.split(`/letter/${applicationNumber}/`)[1])
    .filter((path): path is string => Boolean(path))
    .map((path) => decodeURIComponent(path));
  const byPath = letterPaths.length
    ? await prisma.attachmentVersion.findMany({
        where: { item: { relative_path: { in: letterPaths } } },
        include: { item: true },
      })
    : [];

  const documents: ApplicationDocument[] = [];
  const seen = new Set<number>();
  const addArchived = (version: (typeof byWatermark)[number], relation: string) => {
    if (seen.has(version.id) || !version.storage_ref) return;
    seen.add(version.id);
    documents.push({
      key: `archive-${version.id}`,
      name: version.item.name,
      source: "archive",
      href: `/api/attachments/${version.id}`,
      downloadHref: `/api/attachments/${version.id}?download`,
      relation,
      bytes: Number(version.bytes),
      sourceDate: version.item.source_modified,
      previewable: (version.media_type ?? "").includes("pdf"),
    });
  };
  for (const version of byPath) addArchived(version, "Letter listed by LDA");
  for (const version of byWatermark) addArchived(version, "Application number in the file's watermark");

  const archivedPaths = new Set(byPath.map((version) => version.item.relative_path));
  for (const { raw, resolved } of linkParts) {
    const path = resolved.href?.split(`/letter/${applicationNumber}/`)[1];
    if (path && archivedPaths.has(decodeURIComponent(path))) continue;
    documents.push({
      key: `lda-${raw}`,
      name: resolved.label,
      source: "lda",
      href: resolved.href,
      relation: resolved.href ? "Letter on LDA's website" : "Letter or challan number",
      previewable: false,
    });
  }

  return { application, documents, openErrors };
}
