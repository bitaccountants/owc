/**
 * Copies attachment files into the private GitHub archive as release assets, either
 * from the Dropbox folder of files downloaded earlier or straight from LDA's file server.
 * Resumable: every release carries a manifest asset listing what it holds, and a rerun
 * skips anything a manifest already lists.
 *
 * Zero dependencies; needs Node 24.
 *
 * Environment:
 *   ARCHIVE_REPO          owner/name of the private archive repository (required)
 *   GITHUB_TOKEN          token with contents read/write on that repository (required)
 *   WORKLIST              path to the JSON-lines work list (required unless SOURCE=lda)
 *   SOURCE                "dropbox" (default), "dir", or "lda": list LDA's file server and
 *                         fetch every file the archive does not hold yet
 *   SOURCE_ROOT           with SOURCE=lda: URL of the server's top directory listing (required)
 *   NEWEST_FIRST          with SOURCE=lda: "true" fetches the most recent folders first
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
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, openAsBlob, readFileSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const REPO = process.env.ARCHIVE_REPO ?? "";
const TOKEN = process.env.GITHUB_TOKEN ?? "";
const WORKLIST = process.env.WORKLIST ?? "";
const SOURCE = process.env.SOURCE === "dir" ? "dir" : process.env.SOURCE === "lda" ? "lda" : "dropbox";
const SOURCE_ROOT = new URL(process.env.SOURCE_ROOT || "http://source.invalid/");
const NEWEST_FIRST = process.env.NEWEST_FIRST === "true";
/** GitHub accepts release assets under 2 GiB; anything larger stays at LDA and is only reported. */
const MAX_BYTES = 2 * 1024 ** 3 - 1;
const SOURCE_DIR = process.env.SOURCE_DIR ?? "";
const DROPBOX_ROOT = (process.env.DROPBOX_ROOT ?? "/MBS-Desk/lda-attachments/downloads").replace(/\/$/, "");
const MAX_FILES = Number(process.env.MAX_FILES ?? Infinity);
const MAX_MINUTES = Number(process.env.MAX_MINUTES ?? 330);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 3);
const DRY_RUN = process.env.DRY_RUN === "true";

const PER_RELEASE = 998; // leaves room for two manifests within GitHub's 1,000 assets per release
const SAVE_EVERY = 100;
const RELEASES_PER_PAGE = 5;
const API = "https://api.github.com";

type Work = {
  path: string;
  source_url: string;
  name: string;
  source_modified: string | null;
  bytes: number | null;
  /** Size as the server's listing shows it, rounded ("1.5M"); only known for SOURCE=lda. */
  approx_bytes?: number;
  store_path: string;
  application_number: number | null;
  scan_status: string;
};
type Entry = Omit<Work, "store_path" | "approx_bytes"> & { asset_id: number; asset_name: string; bytes: number; sha256: string };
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
  let response: Response;
  try {
    response = await fetch(url.startsWith("http") ? url : `${API}${url}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } catch (error) {
    // A dropped connection; the request may be repeated.
    if (attempt > 4) throw error;
    await sleep(3000 * attempt);
    return github(url, init, attempt + 1);
  }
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
    // Each release comes with its full list of up to 1,000 assets, so a page of more than a few
    // releases is too heavy for GitHub to answer in time.
    const batch = await githubJson<ApiRelease[]>(`/repos/${REPO}/releases?per_page=${RELEASES_PER_PAGE}&page=${page}`);
    for (const item of batch) {
      const assets = Array.isArray(item.assets) ? item.assets : await listAssets(item.id);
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
    if (batch.length < RELEASES_PER_PAGE) break;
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

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const UNITS: Record<string, number> = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

async function sourceFetch(url: string, timeoutMs: number): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok || response.status === 404 || attempt >= 3) return response;
    } catch (error) {
      if (attempt >= 3) throw error;
    }
    await sleep(3000 * attempt);
  }
}

/**
 * Reads LDA's directory listings (Apache index pages) from the top folder down and returns
 * every file. Folder names are years and months, so they sort by date.
 */
async function listSource(skip: Set<string>): Promise<{ files: Work[]; listed: number }> {
  // Only files the archive lacks are kept: the full listing is several hundred thousand entries.
  const files: Work[] = [];
  let listed = 0;
  const queue: URL[] = [SOURCE_ROOT];
  const seen = new Set([SOURCE_ROOT.href]);
  while (queue.length) {
    const directory = queue.shift()!;
    const response = await sourceFetch(directory.href, 180_000);
    if (!response.ok) throw new Error(`listing ${directory.pathname} answered HTTP ${response.status}`);
    const html = await response.text();
    let here = 0;
    for (const row of html.split(/<tr>/i)) {
      const link = /<a href="([^"?#]+)">/i.exec(row);
      if (!link) continue;
      const url = new URL(link[1], directory);
      // Only what lies below this folder: the "Parent Directory" row points upward.
      if (url.origin !== SOURCE_ROOT.origin || !url.pathname.startsWith(directory.pathname) || url.pathname === directory.pathname) continue;
      if (url.pathname.endsWith("/")) {
        if (!seen.has(url.href) && url.pathname.split("/").length - SOURCE_ROOT.pathname.split("/").length <= 6) {
          seen.add(url.href);
          queue.push(url);
        }
        continue;
      }
      const path = decodeURIComponent(url.pathname.slice(SOURCE_ROOT.pathname.length));
      listed++;
      here++;
      if (skip.has(path)) continue;
      const cells = [...row.matchAll(/<td[^>]*>([^<]*)<\/td>/gi)].map((cell) => cell[1].trim());
      const modified = cells.find((cell) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(cell));
      const size = cells.map((cell) => /^([\d.]+)([KMGT]?)$/.exec(cell)).find(Boolean);
      files.push({
        path,
        source_url: url.href,
        name: path.split("/").pop()!,
        source_modified: modified ? `${modified}:00` : null,
        bytes: null,
        approx_bytes: size ? Math.round(Number(size[1]) * (UNITS[size[2]] ?? 1)) : undefined,
        store_path: path,
        application_number: null,
        scan_status: "pending",
      });
    }
    log(`listed ${decodeURIComponent(directory.pathname)}: ${here} files`);
    await sleep(500);
  }
  // "2026/March/x.pdf" sorts by year, then month, then name; files in the top folder are the oldest.
  const rank = (path: string) => {
    const parts = path.split("/");
    return parts.length < 3 ? 0 : Number(parts[0]) * 100 + MONTHS.indexOf(parts[1].toLowerCase()) + 1;
  };
  files.sort((a, b) => (NEWEST_FIRST ? rank(b.path) - rank(a.path) : rank(a.path) - rank(b.path)) || a.path.localeCompare(b.path));
  return { files, listed };
}

let pdftotext: boolean | undefined;

/** The application number LDA stamps on each page ("OWC NO: 123 | UPLOADED: 01-02-2026"), read with pdftotext. */
function readWatermark(file: string): { application_number: number | null; scan_status: string } {
  if (pdftotext === undefined) {
    try {
      execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
      pdftotext = true;
    } catch {
      pdftotext = false;
      log("pdftotext is not installed; files are stored without reading their application number");
    }
  }
  if (!pdftotext) return { application_number: null, scan_status: "pending" };
  try {
    // The stamp is on every page, so the first few are enough.
    const pages = execFileSync("pdftotext", ["-enc", "UTF-8", "-l", "8", file, "-"], {
      encoding: "utf8",
      timeout: 60_000,
      maxBuffer: 64 * 1024 ** 2,
      stdio: ["ignore", "pipe", "ignore"],
    }).split("\f");
    const counts = new Map<string, number>();
    for (const page of pages) {
      // The stamp runs diagonally, so its letters arrive on separate lines; without whitespace it reads in order.
      const match = /OWCNO:(\d{6,10})\|UPLOADED/i.exec(page.replace(/\s+/g, ""));
      if (match) counts.set(match[1], (counts.get(match[1]) ?? 0) + 1);
    }
    const number = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    // Application numbers are stored as 32-bit integers.
    return number && Number(number) < 2 ** 31
      ? { application_number: Number(number), scan_status: "matched" }
      : { application_number: null, scan_status: "no_match" };
  } catch {
    return { application_number: null, scan_status: "pending" };
  }
}

let temporary = 0;

/**
 * Downloads one file from LDA to a temporary file, so that large scans never sit in memory.
 * Returns its path, size and SHA-256; the caller removes the file.
 */
async function downloadFromSource(work: Work): Promise<{ file: string; bytes: number; sha256: string }> {
  const file = join(tmpdir(), `owc-fetch-${process.pid}-${++temporary}`);
  const handle = await open(file, "w");
  const hash = createHash("sha256");
  let have = 0;
  let total = NaN;
  let stalls = 0;
  try {
    // LDA's server sometimes cuts a large file part-way. Each piece is written before the next is
    // read, so after a cut the download carries on from the last byte instead of starting over.
    while (have !== total) {
      const before = have;
      try {
        const response = await fetch(work.source_url, {
          headers: have ? { Range: `bytes=${have}-` } : {},
          signal: AbortSignal.timeout(15 * 60_000),
        });
        if (response.status === 404) throw new Error("not found at LDA");
        if (have && response.status !== 206) throw new Error(`LDA would not resume the file (HTTP ${response.status})`);
        if (!response.ok || !response.body) throw new Error(`LDA HTTP ${response.status}`);
        total = have
          ? Number(/\/(\d+)$/.exec(response.headers.get("content-range") ?? "")?.[1] ?? NaN)
          : Number(response.headers.get("content-length") ?? NaN);
        if (total > MAX_BYTES) throw new Error(`too large for the archive (${total} bytes)`);
        if (total === 0) throw new Error("the file is empty at LDA");
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          await handle.write(chunk);
          hash.update(chunk);
          have += chunk.length;
        }
        // Without an announced size, the end of the answer is the end of the file.
        if (!Number.isFinite(total)) total = have;
        if (have > total) throw new Error(`size ${have} differs from the ${total} LDA announced`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/not found at LDA|too large|empty at LDA|would not resume|differs from/.test(message)) throw error;
        if (have > before) stalls = 0;
        else if (++stalls >= 8) throw new Error(`LDA cut the download at ${have} of ${total} bytes: ${message}`);
        // LDA's server refuses new connections for a while after cutting one; wait longer each time.
        await sleep(Math.min(5000 * 2 ** stalls, 120_000));
      }
    }
    if (have === 0) throw new Error("the file is empty at LDA");
    await handle.close();
    return { file, bytes: have, sha256: hash.digest("hex") };
  } catch (error) {
    await handle.close().catch(() => undefined);
    rmSync(file, { force: true });
    throw error;
  }
}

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
  if (!REPO || !TOKEN) throw new Error("Set ARCHIVE_REPO and GITHUB_TOKEN.");
  if (SOURCE !== "lda" && !WORKLIST) throw new Error("Set WORKLIST, or SOURCE=lda.");
  if (SOURCE === "lda" && !process.env.SOURCE_ROOT) throw new Error("Set SOURCE_ROOT to the file server's top directory listing.");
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
  let tooLarge = 0;
  if (SOURCE === "lda") {
    const source = await listSource(done);
    listed = source.listed;
    for (const work of source.files) {
      if ((work.approx_bytes ?? 0) > MAX_BYTES) {
        tooLarge++;
        outbox.errors.push({ target: work.path, reason: "Too large for the archive", detail: `Listed at about ${work.approx_bytes} bytes; kept at ${work.source_url}` });
        continue;
      }
      pending.push(work);
    }
    if (tooLarge) log(`${tooLarge} files are too large for the archive and stay at LDA`);
  } else {
    for await (const line of createInterface({ input: createReadStream(WORKLIST, "utf8") })) {
      if (!line.trim()) continue;
      listed++;
      const work = JSON.parse(line) as Work;
      if (!done.has(work.path)) pending.push(work);
    }
  }
  log(`${listed} ${SOURCE === "lda" ? "files at LDA" : "in the work list"}, ${pending.length} still to copy`);
  if (DRY_RUN) {
    const bytes = pending.reduce((sum, work) => sum + (work.bytes ?? work.approx_bytes ?? 0), 0);
    const byFolder = new Map<string, number>();
    for (const work of pending) {
      const folder = work.path.includes("/") ? work.path.slice(0, work.path.lastIndexOf("/")) : "(top folder)";
      byFolder.set(folder, (byFolder.get(folder) ?? 0) + 1);
    }
    for (const [folder, count] of byFolder) log(`  ${folder}: ${count} to copy`);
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
  let lastReport = Date.now();
  const worker = async () => {
    while (!stop && next < pending.length && copied < MAX_FILES) {
      // Large files can take minutes each; the site still hears from the run every few minutes.
      if (Date.now() - lastReport > 3 * 60_000) {
        lastReport = Date.now();
        log(`${copied} copied, ${(copiedBytes / 2 ** 20).toFixed(0)} MiB, ${failed} failed so far`);
        await report("running");
      }
      if (Date.now() > deadline) {
        stop = `time limit of ${MAX_MINUTES} minutes reached`;
        break;
      }
      const work = pending[next++];
      let release: Release | undefined;
      let file: string | undefined;
      try {
        // From LDA a file goes through a temporary file; from Dropbox or a folder it is small enough to hold.
        const fetched = SOURCE === "lda" ? await downloadFromSource(work) : undefined;
        file = fetched?.file;
        const data = fetched ? undefined : await readSource(work);
        const bytes = fetched?.bytes ?? data!.length;
        if (work.bytes !== null && bytes !== work.bytes) {
          throw new Error(`size ${bytes} differs from the catalogue's ${work.bytes}`);
        }
        release = await reserve();
        const taken = new Set(release.entries.map((entry) => entry.asset_name));
        let name = work.name.replace(/[^\w.\-]/g, "_");
        for (let n = 2; taken.has(name); n++) name = `${n}-${work.name.replace(/[^\w.\-]/g, "_")}`;
        const extension = name.split(".").pop()?.toLowerCase() ?? "";
        const asset = await githubJson<ApiAsset>(
          `https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`,
          {
            method: "POST",
            headers: { "Content-Type": MEDIA[extension] ?? "application/octet-stream" },
            body: file ? await openAsBlob(file) : data,
          },
        );
        const { store_path: _, approx_bytes: __, ...rest } = work;
        // Files that come straight from LDA have never been scanned for their application number.
        const scanned = file && extension === "pdf" ? readWatermark(file) : {};
        release.entries.push({
          ...rest,
          ...scanned,
          asset_id: asset.id,
          asset_name: asset.name,
          bytes,
          sha256: fetched?.sha256 ?? createHash("sha256").update(data!).digest("hex"),
        });
        release.dirty = true;
        copied++;
        copiedBytes += bytes;
        counts.copied = copied;
        outbox.attachments.push(catalogueEntry(release, release.entries[release.entries.length - 1]));
        outbox.resolved.push(work.path);
        if (copied % SAVE_EVERY === 0) {
          await saveManifest(release);
          lastReport = Date.now();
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
          const reason = /not found at LDA/i.test(message)
            ? "Not found at LDA"
            : /not found/i.test(message)
              ? "Not found in Dropbox"
              : /too large/.test(message)
                ? "Too large for the archive"
                : /size .* differs/.test(message)
                  ? "Size mismatch"
                  : /must be greater than or equal to 1|empty at LDA/.test(message)
                    ? "Empty file"
                    : "Transfer failed";
          outbox.errors.push({ target: work.path, reason, detail: message.slice(0, 1000) });
          problems.push(`${work.path}: ${message}`);
          log(`failed ${work.path}: ${message}`);
          if (failed >= 50 && failed > copied) stop = "too many failures";
        }
      } finally {
        if (file) rmSync(file, { force: true });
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
