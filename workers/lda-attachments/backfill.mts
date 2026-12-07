/**
 * Copies already-downloaded attachment files into the private GitHub archive
 * as release assets. Resumable: every release carries a manifest.json asset
 * listing what it holds, and a rerun skips anything a manifest already lists.
 *
 * Zero dependencies; needs Node 24.
 *
 * Environment:
 *   ARCHIVE_REPO          owner/name of the private archive repository (required)
 *   GITHUB_TOKEN          token with contents read/write on that repository (required)
 *   WORKLIST              path to the JSON-lines work list (required)
 *   SOURCE                "dropbox" (default) or "dir"
 *   SOURCE_DIR            with SOURCE=dir: folder holding the files, by store_path or bare name
 *   DROPBOX_ROOT          Dropbox folder the store paths are relative to
 *   DROPBOX_ACCESS_TOKEN  short-lived token, or instead:
 *   DROPBOX_APP_KEY, DROPBOX_REFRESH_TOKEN (and DROPBOX_APP_SECRET unless the token came from PKCE)
 *   MAX_FILES             stop after this many uploads (default: no limit)
 *   MAX_MINUTES           stop after this long (default 330)
 *   CONCURRENCY           parallel transfers (default 3)
 *   DRY_RUN               "true" lists what would be copied and changes nothing
 *   OWC_URL, PULL_INGEST_TOKEN  when both are set, progress, failures and the catalogue
 *                         of stored files are reported to the OWC site
 *   RUN_ID                existing OWC run to report into (set by "Run now")
 *   TRIGGER               "manual" (default), "schedule" or "retry"
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const REPO = process.env.ARCHIVE_REPO ?? "";
const TOKEN = process.env.GITHUB_TOKEN ?? "";
const WORKLIST = process.env.WORKLIST ?? "";
const SOURCE = process.env.SOURCE === "dir" ? "dir" : "dropbox";
const SOURCE_DIR = process.env.SOURCE_DIR ?? "";
const DROPBOX_ROOT = (process.env.DROPBOX_ROOT ?? "/MBS-Desk/lda-attachments/downloads").replace(/\/$/, "");
const MAX_FILES = Number(process.env.MAX_FILES ?? Infinity);
const MAX_MINUTES = Number(process.env.MAX_MINUTES ?? 330);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 3);
const DRY_RUN = process.env.DRY_RUN === "true";

const PER_RELEASE = 998; // leaves room for two manifests within GitHub's 1,000 assets per release
const SAVE_EVERY = 100;
const API = "https://api.github.com";

type Work = {
  path: string;
  source_url: string;
  name: string;
  source_modified: string | null;
  bytes: number | null;
  store_path: string;
  application_number: number | null;
  scan_status: string;
};
type Entry = Omit<Work, "store_path"> & { asset_id: number; asset_name: string; bytes: number; sha256: string };
type Release = { id: number; tag: string; entries: Entry[]; manifestAssetIds: number[]; dirty: boolean };

class RateLimited extends Error {}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let logBuffer = "";
const log = (line: string) => {
  const stamped = `${new Date().toISOString().slice(11, 19)} ${line}`;
  console.log(stamped);
  logBuffer = (logBuffer + stamped + "\n").slice(-20_000);
};

// Reporting to the OWC site. A failed report never stops the copy; it is retried with the next one.
const OWC_URL = (process.env.OWC_URL ?? "").replace(/\/$/, "");
const INGEST_TOKEN = process.env.PULL_INGEST_TOKEN ?? "";
const REPORTING = Boolean(OWC_URL && INGEST_TOKEN) && !DRY_RUN;
const startedAt = new Date().toISOString();
let runId = process.env.RUN_ID ? Number(process.env.RUN_ID) : undefined;
const outbox = {
  attachments: [] as Record<string, unknown>[],
  errors: [] as { target: string; reason: string; detail?: string }[],
  resolved: [] as string[],
};
const counts = { copied: 0, failed: 0 };

async function report(status: string, message?: string) {
  if (!REPORTING) return;
  const attachments = outbox.attachments.splice(0, 500);
  const errors = outbox.errors.splice(0, 2000);
  const resolved = outbox.resolved.splice(0, 2000);
  const text = logBuffer;
  logBuffer = "";
  try {
    const response = await fetch(`${OWC_URL}/api/pulls/ingest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${INGEST_TOKEN}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        run: {
          id: runId,
          worker: "attachments",
          trigger: process.env.TRIGGER || "manual",
          status,
          started_at: startedAt,
          finished_at: status === "running" ? undefined : new Date().toISOString(),
          new_count: counts.copied,
          failed_count: counts.failed,
          message,
          log_append: text || undefined,
        },
        attachments,
        errors,
        resolved,
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
    runId = ((await response.json()) as { run_id: number }).run_id;
    if (process.env.RUN_ID_FILE && runId) writeFileSync(process.env.RUN_ID_FILE, String(runId));
  } catch (error) {
    outbox.attachments.unshift(...attachments);
    outbox.errors.unshift(...errors);
    outbox.resolved.unshift(...resolved);
    logBuffer = text + logBuffer;
    console.log(`could not report to the site: ${error instanceof Error ? error.message : error}`);
  }
}

/** Sends everything waiting in the outbox, 500 catalogue entries at a time. */
async function flush(status: string, message?: string) {
  for (let i = 0; i < 400 && outbox.attachments.length > 500; i++) {
    const before = outbox.attachments.length;
    await report("running");
    if (outbox.attachments.length >= before) break;
  }
  await report(status, message);
}

// The archive token's hourly allowance is shared with everything else that uses the
// same GitHub account, so the worker pauses before it runs dry and waits out any limit.
const RESERVE = Number(process.env.RATE_RESERVE ?? 400);
let pauseUntil = 0;

function pauseFor(response: Response, why: string) {
  const reset = Number(response.headers.get("x-ratelimit-reset") ?? 0) * 1000;
  const retryAfter = Number(response.headers.get("retry-after") ?? 0) * 1000;
  const until = Math.max(reset, retryAfter ? Date.now() + retryAfter : 0) || Date.now() + 10 * 60_000;
  const target = Math.min(until + 5000, Date.now() + 65 * 60_000);
  if (target > pauseUntil) {
    pauseUntil = target;
    log(`${why}; pausing ${Math.ceil((target - Date.now()) / 60_000)} minutes`);
    void report("running");
  }
}

async function github(url: string, init: RequestInit = {}, attempt = 1): Promise<Response> {
  while (Date.now() < pauseUntil) await sleep(Math.min(pauseUntil - Date.now(), 30_000));
  const response = await fetch(url.startsWith("http") ? url : `${API}${url}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  if (response.status === 403 || response.status === 429) {
    const text = await response.clone().text();
    if (/rate limit|abuse/i.test(text)) {
      if (attempt > 40) throw new RateLimited("GitHub request limit did not clear");
      pauseFor(response, "GitHub request limit reached");
      return github(url, init, attempt + 1);
    }
  }
  if (response.status >= 500 && attempt <= 3) {
    await sleep(2000 * attempt);
    return github(url, init, attempt + 1);
  }
  const remaining = response.headers.get("x-ratelimit-remaining");
  if (remaining !== null && Number(remaining) < RESERVE) {
    pauseFor(response, `only ${remaining} GitHub requests left this hour`);
  }
  return response;
}

async function githubJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await github(url, init);
  if (!response.ok) throw new Error(`GitHub ${init?.method ?? "GET"} ${url}: HTTP ${response.status} ${await response.text()}`);
  return response.json() as Promise<T>;
}

type ApiAsset = { id: number; name: string; size: number };
type ApiRelease = { id: number; tag_name: string; assets: ApiAsset[] };

async function listAssets(releaseId: number) {
  const assets: ApiAsset[] = [];
  for (let page = 1; ; page++) {
    const batch = await githubJson<ApiAsset[]>(`/repos/${REPO}/releases/${releaseId}/assets?per_page=100&page=${page}`);
    assets.push(...batch);
    if (batch.length < 100) return assets;
  }
}

const isManifest = (name: string) => /^manifest(-\d+)?\.json$/.test(name);
/** Newest manifest first; the original fixed name "manifest.json" counts as oldest. */
const manifestOrder = (name: string) => Number(/^manifest-(\d+)\.json$/.exec(name)?.[1] ?? 0);

/** Loads every release and its manifest. Assets missing from a manifest are removed so they are copied again. */
async function loadReleases(): Promise<Release[]> {
  const releases: Release[] = [];
  for (let page = 1; ; page++) {
    const batch = await githubJson<ApiRelease[]>(`/repos/${REPO}/releases?per_page=100&page=${page}`);
    for (const item of batch) {
      const assets = await listAssets(item.id);
      const manifests = assets
        .filter((asset) => isManifest(asset.name))
        .sort((a, b) => manifestOrder(b.name) - manifestOrder(a.name));
      let entries: Entry[] = [];
      if (manifests.length > 0) {
        const response = await github(`/repos/${REPO}/releases/assets/${manifests[0].id}`, {
          headers: { Accept: "application/octet-stream" },
        });
        if (!response.ok) throw new Error(`Could not read the manifest of ${item.tag_name}: HTTP ${response.status}`);
        entries = (await response.json()).files;
      }
      const known = new Set(entries.map((entry) => entry.asset_id));
      const present = new Set(assets.map((asset) => asset.id));
      const release: Release = {
        id: item.id,
        tag: item.tag_name,
        entries,
        manifestAssetIds: manifests.map((asset) => asset.id),
        dirty: manifests.length > 1,
      };
      // Entries whose asset has gone are dropped; assets no manifest lists were interrupted mid-run.
      const kept = entries.filter((entry) => present.has(entry.asset_id));
      if (kept.length !== entries.length) {
        release.entries = kept;
        release.dirty = true;
      }
      for (const asset of assets) {
        if (isManifest(asset.name) || known.has(asset.id)) continue;
        log(`${item.tag_name}: removing unrecorded asset ${asset.name}`);
        if (!DRY_RUN) await github(`/repos/${REPO}/releases/assets/${asset.id}`, { method: "DELETE" });
      }
      releases.push(release);
    }
    if (batch.length < 100) break;
  }
  return releases.sort((a, b) => a.tag.localeCompare(b.tag));
}

/**
 * Writes the release's manifest under a new name and only then removes the older ones,
 * so an interruption can never leave a release without a manifest.
 */
async function saveManifest(release: Release) {
  if (!release.dirty || DRY_RUN) return;
  const previous = release.manifestAssetIds;
  // A full release has no room for a second manifest; there the old one has to go first.
  const noRoom = release.entries.length + previous.length >= 1000;
  const remove = async () => {
    for (const id of previous) await github(`/repos/${REPO}/releases/assets/${id}`, { method: "DELETE" });
  };
  if (noRoom) await remove();
  const body = JSON.stringify({ release: release.tag, updated_at: new Date().toISOString(), files: release.entries });
  const asset = await githubJson<ApiAsset>(
    `https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=manifest-${Date.now()}.json`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body },
  );
  release.manifestAssetIds = [asset.id];
  release.dirty = false;
  if (!noRoom) await remove();
}

async function createRelease(number: number): Promise<Release> {
  const tag = `batch-${String(number).padStart(4, "0")}`;
  const created = await githubJson<ApiRelease>(`/repos/${REPO}/releases`, {
    method: "POST",
    body: JSON.stringify({ tag_name: tag, name: tag, body: "Attachment files. See manifest.json for contents." }),
  });
  log(`created release ${tag}`);
  return { id: created.id, tag, entries: [], manifestAssetIds: [], dirty: true };
}

let dropboxToken = process.env.DROPBOX_ACCESS_TOKEN ?? "";
let dropboxExpires = dropboxToken ? Infinity : 0;

async function dropboxAccessToken() {
  if (Date.now() < dropboxExpires) return dropboxToken;
  const { DROPBOX_APP_KEY: key, DROPBOX_APP_SECRET: secret, DROPBOX_REFRESH_TOKEN: refresh } = process.env;
  if (!key || !refresh) {
    throw new Error("Set DROPBOX_ACCESS_TOKEN, or DROPBOX_APP_KEY and DROPBOX_REFRESH_TOKEN.");
  }
  // A refresh token issued through PKCE needs only the app key; the app secret is optional.
  const response = await fetch("https://api.dropbox.com/oauth2/token", {
    method: "POST",
    headers: secret ? { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}` } : {},
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refresh,
      ...(secret ? {} : { client_id: key }),
    }),
  });
  if (!response.ok) throw new Error(`Dropbox token refresh failed: HTTP ${response.status}`);
  const data = (await response.json()) as { access_token: string; expires_in: number };
  dropboxToken = data.access_token;
  dropboxExpires = Date.now() + (data.expires_in - 300) * 1000;
  return dropboxToken;
}

/** Dropbox-API-Arg must be ASCII; other characters are sent as \uXXXX escapes. */
const headerJson = (value: unknown) =>
  JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

async function readSource(work: Work): Promise<Buffer> {
  if (SOURCE === "dir") {
    const candidates = [join(SOURCE_DIR, work.store_path), join(SOURCE_DIR, work.name)];
    const found = candidates.find((candidate) => existsSync(candidate));
    if (!found) throw new Error("not found in SOURCE_DIR");
    return readFileSync(found);
  }
  for (let attempt = 1; ; attempt++) {
    const response = await fetch("https://content.dropboxapi.com/2/files/download", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await dropboxAccessToken()}`,
        "Dropbox-API-Arg": headerJson({ path: `${DROPBOX_ROOT}/${work.store_path}` }),
      },
    });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
    if (response.status === 401) dropboxExpires = 0;
    if (response.status === 409) throw new Error("not found in Dropbox");
    if (attempt >= 3) throw new Error(`Dropbox HTTP ${response.status}`);
    await sleep((Number(response.headers.get("retry-after")) || 2 * attempt) * 1000);
  }
}

const MEDIA: Record<string, string> = {
  pdf: "application/pdf", zip: "application/zip", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};


function catalogueEntry(release: Release, entry: Entry) {
  const extension = entry.name.split(".").pop()?.toLowerCase() ?? "";
  return {
    source_url: entry.source_url,
    relative_path: entry.path,
    name: entry.name,
    source_modified: entry.source_modified,
    bytes: entry.bytes,
    sha256: entry.sha256,
    media_type: MEDIA[extension] ?? "application/octet-stream",
    storage_ref: `github-release:${REPO}:${release.tag}:${entry.asset_id}`,
    application_number: entry.application_number,
    scan_status: entry.scan_status,
  };
}

async function main() {
  if (!REPO || !TOKEN || !WORKLIST) throw new Error("Set ARCHIVE_REPO, GITHUB_TOKEN and WORKLIST.");
  if (SOURCE === "dir" && !SOURCE_DIR) throw new Error("Set SOURCE_DIR when SOURCE=dir.");
  const deadline = Date.now() + MAX_MINUTES * 60_000;

  // Report first, so the site shows the run as started even while GitHub's allowance is being waited on.
  log("starting");
  await report("running");
  const releases = await loadReleases();
  const done = new Set(releases.flatMap((release) => release.entries.map((entry) => entry.path)));
  log(`${releases.length} releases hold ${done.size} files`);

  // Tell the site what the archive already holds; entries it knows are skipped there.
  for (const release of releases) {
    for (const entry of release.entries) outbox.attachments.push(catalogueEntry(release, entry));
  }
  await flush("running");

  const pending: Work[] = [];
  let listed = 0;
  for await (const line of createInterface({ input: createReadStream(WORKLIST, "utf8") })) {
    if (!line.trim()) continue;
    listed++;
    const work = JSON.parse(line) as Work;
    if (!done.has(work.path)) pending.push(work);
  }
  log(`${listed} in the work list, ${pending.length} still to copy`);
  if (DRY_RUN) {
    const bytes = pending.reduce((sum, work) => sum + (work.bytes ?? 0), 0);
    log(`dry run: would copy ${pending.length} files, ${(bytes / 2 ** 30).toFixed(1)} GiB, into about ${Math.ceil(pending.length / PER_RELEASE)} releases`);
    return;
  }

  let current = releases.findLast((release) => release.entries.length < PER_RELEASE);
  let copied = 0;
  let copiedBytes = 0;
  let failed = 0;
  let stop = "";
  const problems: string[] = [];

  // One release is filled at a time; `reserved` keeps parallel transfers within its limit.
  let reserved = 0;
  let gate: Promise<unknown> = Promise.resolve();
  const reserve = () => {
    const turn = gate.then(async () => {
      if (current && current.entries.length + reserved >= PER_RELEASE) {
        // Let in-flight transfers settle; failed ones free their place.
        while (reserved > 0) await sleep(200);
      }
      if (!current || current.entries.length >= PER_RELEASE) {
        if (current) await saveManifest(current);
        current = await createRelease(releases.length + 1);
        releases.push(current);
      }
      reserved++;
      return current;
    });
    gate = turn.catch(() => undefined);
    return turn;
  };

  let next = 0;
  const worker = async () => {
    while (!stop && next < pending.length && copied < MAX_FILES) {
      if (Date.now() > deadline) {
        stop = `time limit of ${MAX_MINUTES} minutes reached`;
        break;
      }
      const work = pending[next++];
      let release: Release | undefined;
      try {
        const data = await readSource(work);
        if (work.bytes !== null && data.length !== work.bytes) {
          throw new Error(`size ${data.length} differs from the catalogue's ${work.bytes}`);
        }
        release = await reserve();
        const taken = new Set(release.entries.map((entry) => entry.asset_name));
        let name = work.name.replace(/[^\w.\-]/g, "_");
        for (let n = 2; taken.has(name); n++) name = `${n}-${work.name.replace(/[^\w.\-]/g, "_")}`;
        const extension = name.split(".").pop()?.toLowerCase() ?? "";
        const asset = await githubJson<ApiAsset>(
          `https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`,
          { method: "POST", headers: { "Content-Type": MEDIA[extension] ?? "application/octet-stream" }, body: data },
        );
        const { store_path: _, ...rest } = work;
        release.entries.push({
          ...rest,
          asset_id: asset.id,
          asset_name: asset.name,
          bytes: data.length,
          sha256: createHash("sha256").update(data).digest("hex"),
        });
        release.dirty = true;
        copied++;
        copiedBytes += data.length;
        counts.copied = copied;
        outbox.attachments.push(catalogueEntry(release, release.entries[release.entries.length - 1]));
        outbox.resolved.push(work.path);
        if (copied % SAVE_EVERY === 0) {
          await saveManifest(release);
          await report("running");
          log(`${copied} copied, ${(copiedBytes / 2 ** 20).toFixed(0)} MiB, current release ${release.tag}`);
        }
      } catch (error) {
        if (error instanceof RateLimited) {
          stop = error.message;
        } else {
          failed++;
          counts.failed = failed;
          const message = error instanceof Error ? error.message : String(error);
          const reason = /not found/i.test(message) ? "Not found in Dropbox" : /size .* differs/.test(message) ? "Size mismatch" : "Transfer failed";
          outbox.errors.push({ target: work.path, reason, detail: message.slice(0, 1000) });
          problems.push(`${work.path}: ${message}`);
          log(`failed ${work.path}: ${message}`);
          if (failed >= 50 && failed > copied) stop = "too many failures";
        }
      } finally {
        if (release) reserved--;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  for (const release of releases) await saveManifest(release);
  const left = pending.length - copied - failed;
  log(`finished: ${copied} copied (${(copiedBytes / 2 ** 20).toFixed(0)} MiB), ${failed} failed, ${left} left${stop ? `; stopped because ${stop}` : ""}`);
  if (problems.length) log(`first problems:\n  ${problems.slice(0, 10).join("\n  ")}`);
  await flush(stop === "too many failures" ? "failed" : failed ? "partial" : "succeeded", stop || undefined);
  if (stop === "too many failures") process.exitCode = 1;
}

await main();
