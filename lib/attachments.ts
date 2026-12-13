import prisma from "@/lib/prisma";

/**
 * Storage references look like
 *   github-release:<owner>/<repo>:<release tag>:<asset id>
 * Only the location is stored, so files can move to other storage without a schema change.
 */
export function parseStorageRef(ref: string) {
  const match = /^github-release:([\w.-]+\/[\w.-]+):([^:]+):(\d+)$/.exec(ref);
  return match ? { repo: match[1], tag: match[2], assetId: match[3] } : null;
}

/** Fetches the bytes of a stored file from the private archive. Server-side only. */
export async function fetchStoredFile(ref: string, range?: string | null) {
  const location = parseStorageRef(ref);
  const token = process.env.GITHUB_ATTACHMENTS_TOKEN;
  if (!location) throw new Error("Unknown storage reference");
  if (!token) throw new Error("GITHUB_ATTACHMENTS_TOKEN is not set");
  return fetch(`https://api.github.com/repos/${location.repo}/releases/assets/${location.assetId}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/octet-stream",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(range ? { Range: range } : {}),
    },
    // GitHub answers with a redirect to short-lived storage; follow it on the server.
    redirect: "follow",
    cache: "no-store",
  });
}

/** One page of archived files, newest source date first, optionally only those of one application. */
export async function listAttachments(take = 50, applicationNumber?: number, page = 1) {
  const where = applicationNumber ? { application_number: applicationNumber } : undefined;
  try {
    const [versions, matching, items, stored] = await Promise.all([
      prisma.attachmentVersion.findMany({
        where,
        // Source dates are stored as "YYYY-MM-DD HH:MM:SS", so text order is date order.
        // Item and version ids break ties between files changed in the same minute.
        orderBy: [{ item: { source_modified: "desc" } }, { item_id: "desc" }, { id: "desc" }],
        skip: (page - 1) * take,
        take,
        include: { item: true },
      }),
      prisma.attachmentVersion.count({ where }),
      prisma.attachmentItem.count(),
      prisma.attachmentVersion.aggregate({ _count: true, _sum: { bytes: true } }),
    ]);
    return {
      ready: true,
      versions,
      matching,
      items,
      storedCount: stored._count,
      storedBytes: Number(stored._sum.bytes ?? 0),
    };
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2021" || code === "P2022") {
      return { ready: false, versions: [], matching: 0, items: 0, storedCount: 0, storedBytes: 0 };
    }
    throw error;
  }
}

export function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
