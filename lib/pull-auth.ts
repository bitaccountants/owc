import { timingSafeEqual } from "node:crypto";

/** True when the request carries the worker token from PULL_INGEST_TOKEN. */
export function isWorker(request: Request) {
  const expected = process.env.PULL_INGEST_TOKEN;
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!expected || !given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
