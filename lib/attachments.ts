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

export async function listAttachments(take = 100, applicationNumber?: number) {
  try {
    const [versions, items, stored] = await Promise.all([
      prisma.attachmentVersion.findMany({
        where: applicationNumber ? { application_number: applicationNumber } : undefined,
        orderBy: { created_at: "desc" },
        take,
        include: { item: true },
      }),
      prisma.attachmentItem.count(),
      prisma.attachmentVersion.aggregate({ _count: true, _sum: { bytes: true } }),
    ]);
    return { ready: true, versions, items, storedCount: stored._count, storedBytes: Number(stored._sum.bytes ?? 0) };
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2021" || code === "P2022") {
      return { ready: false, versions: [], items: 0, storedCount: 0, storedBytes: 0 };
    }
    throw error;
  }
}

export function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
