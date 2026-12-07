import prisma from "@/lib/prisma";

export const LDA_CONNECTIONS_MAX = 5;
export const LDA_CONNECTIONS_DEFAULT = 2;
const KEY = "lda_connections";

const clamp = (value: number) =>
  Math.min(Math.max(Math.round(value) || LDA_CONNECTIONS_DEFAULT, 1), LDA_CONNECTIONS_MAX);

/** How many requests may be open to LDA at once, across every running application job. */
export async function getLdaConnections() {
  try {
    const row = await prisma.setting.findUnique({ where: { key: KEY } });
    return row ? clamp(Number(row.value)) : LDA_CONNECTIONS_DEFAULT;
  } catch {
    return LDA_CONNECTIONS_DEFAULT;
  }
}

export async function setLdaConnections(value: number) {
  const connections = clamp(value);
  await prisma.setting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: String(connections) },
    update: { value: String(connections) },
  });
  return connections;
}

/**
 * The share of the limit one application job may use. Jobs running side by side split it,
 * so two jobs under a limit of 5 get 2 each and the total never exceeds the setting.
 */
export async function ldaConnectionsPerJob() {
  const [limit, running] = await Promise.all([
    getLdaConnections(),
    prisma.pullRun.count({ where: { worker: "applications", status: "running" } }),
  ]);
  return Math.max(1, Math.floor(limit / Math.max(1, running)));
}
