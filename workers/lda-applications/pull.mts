/**
 * LDA application pull worker (TypeScript port of md.py's API mode).
 *
 * Fetches https://lda.gop.pk/api/one-window-status?newbpr=<application number>,
 * maps each response to the 14 application columns and reports to the OWC site.
 * The worker never talks to PostgreSQL: it reads its work list from
 * GET /api/pulls/work and sends results to POST /api/pulls/ingest.
 *
 * Environment:
 *   OWC_URL             Base URL of the OWC site (required unless DRY_RUN=true)
 *   PULL_INGEST_TOKEN   Worker token (required unless DRY_RUN=true)
 *   RUN_ID              Existing run to report into (set by "Run now")
 *   MODE                "pull" (default), "retry", or "update" (re-check unfinished applications, as update.py did)
 *   LIMIT               With MODE=update: how many applications to compare in one run, default 25000
 *   TRIGGER             "schedule" (default), "manual" or "retry"
 *   APP_NUMBERS         Specific application numbers, separated by commas or spaces (md.py --app-no)
 *   REFRESH             "true" replaces stored records with what LDA returns now (for APP_NUMBERS)
 *   RECHECK             "true" searches for the end of every month again, including months already confirmed
 *   MONTHS              Months to scan in full, e.g. "2508-2610", "aug25" or "2601,2603" (md.py --month)
 *   LDA_STATUS_API_URL  Default https://lda.gop.pk/api/one-window-status
 *   DELAY_MS            Pause after each request on a connection, default 500
 *   RATE_RESERVE        Requests of LDA's per-minute allowance left unused for other jobs, default 2
 *   CONCURRENCY         Parallel requests until the site sends this job its share, 1 to 5, default 2
 *   MAX_MISSES          Unknown numbers in a row before a month is considered finished, default 100
 *   END_SLACK_DAYS      Working days the latest application may trail the month end (or today), default 3
 *   MAX_REQUESTS        Upper bound on requests per run, default 5000
 *   DRY_RUN             "true" prints mapped rows (names and identity numbers masked) and reports nothing
 */

import { writeFileSync } from "node:fs";

const API_URL = process.env.LDA_STATUS_API_URL ?? "https://lda.gop.pk/api/one-window-status";
const OWC_URL = (process.env.OWC_URL ?? "").replace(/\/$/, "");
const TOKEN = process.env.PULL_INGEST_TOKEN ?? "";
const MODE = process.env.MODE === "retry" ? "retry" : process.env.MODE === "update" ? "update" : "pull";
/** Statuses that mean LDA has not decided yet ("Pending" is the old site's wording). */
const UNFINISHED = ["in process", "pending"];
const TRIGGER = process.env.TRIGGER ?? (MODE === "retry" ? "retry" : "schedule");
const DELAY_MS = Number(process.env.DELAY_MS ?? 500);
const MAX_MISSES = Number(process.env.MAX_MISSES ?? 100);
const END_SLACK_DAYS = Number(process.env.END_SLACK_DAYS ?? 3);
const MAX_REQUESTS = Number(process.env.MAX_REQUESTS ?? 5000);
const DRY_RUN = process.env.DRY_RUN === "true";

// Parallel requests to LDA. The site hands each job its share of one overall limit (at most 5).
// What actually bounds the pace is LDA's per-minute allowance, handled in fetchApplication.
const clampConnections = (value: number) => Math.min(Math.max(Math.floor(value) || 1, 1), 5);
let allowedConnections = clampConnections(Number(process.env.CONCURRENCY ?? 2));
const connections = () => allowedConnections;
const REFRESH = process.env.REFRESH === "true";
const RECHECK = process.env.RECHECK === "true";
const BATCH = 50;
const USER_AGENT = "Mozilla/5.0 (compatible; owc-application-worker/1.0)";

export type ApplicationRow = {
  application_number: number;
  type: string | null;
  application_date: string | null;
  due_date: string | null;
  property_number: string | null;
  block: string | null;
  society: string | null;
  identity_card: string | null;
  full_name: string | null;
  father_name: string | null;
  comments: string | null;
  issued_date: string | null;
  status: string | null;
  link: string | null;
};

type Failure = { target: string; reason: string; detail?: string };
class NoData extends Error {}
/** LDA's own back end failed for this number; trying again at once does not help. */
class Incomplete extends Error {}
class StructureChanged extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Collapses whitespace and treats the source's placeholders ("----", "N/A") as empty. */
export function cleanText(value: unknown): string {
  if (value === null || value === undefined) return "";
  // Control characters, including the NUL bytes some LDA comments carry, cannot be stored and are dropped,
  // as md.py did.
  const text = String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || /^-+$/.test(text)) return "";
  if (["N/A", "N.A.", "NULL", "NONE"].includes(text.toUpperCase())) return "";
  return text;
}

/** LDA sends disposal comments base64-encoded; plain text is returned unchanged. */
export function decodeBase64Text(value: unknown): string {
  const text = cleanText(value);
  if (!text || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return text;
  const bytes = Buffer.from(text, "base64");
  if (bytes.toString("base64").replace(/=+$/, "") !== text.replace(/=+$/, "")) return text;
  return cleanText(bytes.toString("utf8"));
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** Parses DD-MON-YY, DD-MON-YYYY, DD/MM/YYYY and YYYY-MM-DD to midnight UTC. */
export function parseDate(value: string): string | null {
  const text = value.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/.exec(text);
  if (match) {
    d = Number(match[1]);
    m = MONTHS.indexOf(match[2].toUpperCase());
    y = Number(match[3]);
    // Two-digit years follow Python's %y: 00-68 are 2000s, 69-99 are 1900s.
    if (match[3].length === 2) y += y <= 68 ? 2000 : 1900;
  } else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text))) {
    [d, m, y] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  } else if ((match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text))) {
    [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  } else {
    return null;
  }
  const date = new Date(Date.UTC(y, m, d));
  if (m < 0 || date.getUTCMonth() !== m || date.getUTCDate() !== d) return null;
  return date.toISOString();
}

const DAY = 86_400_000;
const isWorkingDay = (date: Date) => date.getUTCDay() !== 0 && date.getUTCDay() !== 6;

/** Working days (Monday to Friday) after `from`, up to and including `to`. Dates are whole days in UTC. */
export function workingDaysBetween(from: Date, to: Date) {
  let count = 0;
  for (let day = from.getTime() + DAY; day <= to.getTime(); day += DAY) {
    if (isWorkingDay(new Date(day))) count++;
  }
  return count;
}

/**
 * Says why a month's scan may have stopped too early, or "" when the stop is plausible.
 * LDA takes applications on working days, so the latest application of a finished month
 * should be dated within a few working days of the month's end, and that of the current
 * month within a few working days of today (Pakistan time). Weekends are not counted.
 */
export function endLooksEarly(prefix: number, latest: string | null, now = new Date(), allowed = END_SLACK_DAYS) {
  const year = 2000 + Math.floor(prefix / 100);
  const month = (prefix % 100) - 1;
  const today = new Date(now.getTime() + 5 * 3_600_000); // Pakistan is UTC+5
  const todayDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const monthStart = new Date(Date.UTC(year, month, 1));
  const monthEnd = new Date(Date.UTC(year, month + 1, 0));
  if (monthStart > todayDate) return ""; // a month that has not begun has no applications
  const reference = monthEnd < todayDate ? monthEnd : todayDate;
  const label = reference.toISOString().slice(0, 10);

  if (!latest) {
    const elapsed = workingDaysBetween(new Date(monthStart.getTime() - DAY), reference);
    return elapsed > allowed ? `no application found although ${elapsed} working days have passed by ${label}` : "";
  }
  const latestDate = new Date(`${latest.slice(0, 10)}T00:00:00Z`);
  const behind = workingDaysBetween(latestDate, reference);
  return behind > allowed
    ? `the latest application is dated ${latest.slice(0, 10)}, ${behind} working days before ${label}`
    : "";
}

/** True once the calendar month of a YYMM prefix has ended in Pakistan time. */
export function monthIsOver(prefix: number, now = new Date()) {
  const today = new Date(now.getTime() + 5 * 3_600_000);
  const nextMonthStart = Date.UTC(2000 + Math.floor(prefix / 100), prefix % 100, 1);
  return Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) >= nextMonthStart;
}

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * Reads a month selection into YYMM prefixes. Accepts "2508", md.py's "aug25",
 * lists ("2508,2510") and ranges ("2508-2610" or "aug25-oct26").
 */
export function parseMonths(input: string): number[] {
  const one = (text: string) => {
    const t = text.trim().toLowerCase();
    const named = /^([a-z]{3})(\d{2})$/.exec(t);
    if (named && MONTH_NAMES.includes(named[1])) return Number(named[2]) * 100 + MONTH_NAMES.indexOf(named[1]) + 1;
    if (/^\d{4}$/.test(t) && Number(t.slice(2)) >= 1 && Number(t.slice(2)) <= 12) return Number(t);
    throw new Error(`"${text}" is not a month. Use YYMM such as 2508, or a name such as aug25.`);
  };
  const result: number[] = [];
  for (const part of input.split(/[\s,;]+/).filter(Boolean)) {
    const [from, to] = part.split("-");
    let month = one(from);
    const end = to ? one(to) : month;
    if (end < month) throw new Error(`Month range "${part}" runs backwards.`);
    for (let guard = 0; month <= end && guard < 240; guard++) {
      result.push(month);
      month = month % 100 === 12 ? (Math.floor(month / 100) + 1) * 100 + 1 : month + 1;
    }
  }
  return [...new Set(result)];
}

function first(application: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = cleanText(application[key]);
    if (value) return value;
  }
  return "";
}

/** Maps an /api/one-window-status payload to the application columns, as md.py does. */
export function mapPayload(appNo: number, payload: unknown): ApplicationRow {
  if (payload && typeof payload === "object" && "_incomplete" in payload) {
    throw new Incomplete("LDA could not read this application from its own system (incomplete data)");
  }
  if (!payload || typeof payload !== "object" || !("application" in payload)) {
    throw new StructureChanged("Response has no application object");
  }
  const application = (payload as { application: unknown }).application as Record<string, unknown> | null;
  if (!application || typeof application !== "object" || Object.keys(application).length === 0) {
    // Only LDA's explicit "invalid number" answer means the number does not exist.
    throw new Incomplete("LDA returned an empty application");
  }
  if (cleanText(application.IS_ERR) === "1") {
    throw new NoData(cleanText(application.ERR) || "Unknown application number");
  }
  if (!("APPLICATION_STATUS" in application) && !("APPLICATION_TYPE" in application)) {
    throw new StructureChanged(`Unexpected application fields: ${Object.keys(application).join(", ")}`);
  }

  const links: string[] = [];
  const { letters, challans } = payload as { letters?: unknown; challans?: unknown };
  for (const letter of Array.isArray(letters) ? letters : []) {
    const no = cleanText(letter?.LETTER_NO);
    if (no) links.push(no);
  }
  for (const challan of Array.isArray(challans) ? challans : []) {
    if (!challan || typeof challan !== "object") continue;
    const value = first(challan, "C_NO", "CHALLAN_NO", "CHALLAN_ID", "CHALLAN_FILE", "LETTER_NO", "CID");
    if (value) links.push(value);
  }

  const text = (value: string) => value || null;
  const date = (value: string) => (value ? parseDate(value) : null);
  const row: ApplicationRow = {
    application_number: appNo,
    type: text(first(application, "APPLICATION_TYPE")),
    application_date: date(first(application, "APPLICATION_DATE")),
    due_date: date(first(application, "DUE_DATE", "EST_DISPOSAL_DATE")),
    property_number: text(first(application, "PLOT_NO")),
    block: text(first(application, "BLOCK")),
    society: text(first(application, "SCHEME_NAME")),
    identity_card: text(first(application, "NIC_NO", "CNIC", "CNIC_NO").replace(/\D/g, "")),
    full_name: text(first(application, "PERSON_NAME")),
    father_name: text(first(application, "FATHER_HUSBAND_NAME", "FATHER_NAME", "HUSBAND_NAME")),
    comments: text(decodeBase64Text(application.DISPOSAL_COMMENTS) || first(application, "COMMENTS")),
    issued_date: date(first(application, "DISAPPROVED_ON", "APPROVED_ON", "ACT_DISPOSAL_DATE")),
    status: text(first(application, "APPLICATION_STATUS")),
    link: text(links.join(";")),
  };
  const { application_number: _, link, ...details } = row;
  if (Object.values(details).every((value) => !value)) {
    if (!link) throw new NoData("All fields empty");
    // Letters without any application details would be saved as a blank row; record it for retry instead.
    throw new Incomplete("LDA returned letters but no application details");
  }
  return row;
}

// LDA allows a fixed number of requests per minute from one address (30 when measured) and
// reports the remaining allowance in its response headers. Every job on this server draws on
// the same allowance, so pacing by these headers shares it between jobs without coordination.
const RATE_RESERVE = Number(process.env.RATE_RESERVE ?? 2);
let rateRemaining = Number.POSITIVE_INFINITY;
let rateResetAt = 0;
let rateWaits = 0;

/** LDA's allowance returns at a fixed second of every minute; a refusal reveals which one. */
const WINDOW_MS = 60_000;
let windowAnchor = 0;

/** When the allowance is next expected back. Until a refusal has shown the boundary, look again soon. */
function nextReset() {
  if (!windowAnchor) return Date.now() + 10_000;
  const elapsed = Date.now() - windowAnchor;
  return windowAnchor + Math.ceil((elapsed + 1) / WINDOW_MS) * WINDOW_MS + 750;
}

function noteAllowance(response: Response) {
  const reset = Number(response.headers.get("x-ratelimit-reset")) * 1000;
  if (Number.isFinite(reset) && reset > 0) windowAnchor = reset;
  const remaining = Number(response.headers.get("x-ratelimit-remaining"));
  if (response.headers.has("x-ratelimit-remaining") && Number.isFinite(remaining)) {
    rateRemaining = remaining;
    rateResetAt = nextReset();
  }
}

/** Waits while this minute's allowance is nearly used up. */
async function waitForAllowance() {
  while (rateRemaining <= RATE_RESERVE && Date.now() < rateResetAt) {
    await sleep(Math.min(rateResetAt - Date.now() + 100, 5000));
  }
  // Past the expected reset: let requests through again; their answers say what is really left.
  if (Date.now() >= rateResetAt) rateRemaining = Number.POSITIVE_INFINITY;
}

async function fetchApplication(appNo: number): Promise<ApplicationRow> {
  // Numbers from before 2025 have seven digits; LDA only finds those when app_no is sent as well.
  const url = `${API_URL}?newbpr=${appNo}${appNo < 100_000_000 ? `&app_no=${appNo}` : ""}`;
  let lastError: unknown;
  let refusals = 0;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await waitForAllowance();
      const response = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      noteAllowance(response);
      if (response.status === 429) {
        // The allowance is used up. Wait as long as LDA asks, then ask again; this is not a failure.
        const wait = (Number(response.headers.get("retry-after")) || 30) * 1000 + 1000;
        rateRemaining = 0;
        rateResetAt = Date.now() + wait;
        rateWaits++;
        if (++refusals > 20) throw new Error("HTTP 429 (rate limited) twenty times in a row");
        await sleep(wait);
        attempt--;
        continue;
      }
      if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
      if (!response.ok) throw new StructureChanged(`HTTP ${response.status}`);
      const body = await response.text();
      let payload: unknown;
      try {
        payload = JSON.parse(body);
      } catch {
        throw new StructureChanged("Response was not JSON (possibly a block page)");
      }
      return mapPayload(appNo, payload);
    } catch (error) {
      // An odd answer is retried like a network error: LDA sometimes returns one under load.
      if (error instanceof NoData || error instanceof Incomplete) throw error;
      lastError = error;
      await sleep(1000 * attempt * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function site(path: string, init?: RequestInit) {
  // The site may be restarting for a deployment; give it a few chances before giving up.
  let lastError: unknown;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const response = await fetch(`${OWC_URL}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(60_000),
      });
      if (response.ok) return response.json();
      const text = await response.text();
      if (response.status < 500) throw new StructureChanged(`${path} answered HTTP ${response.status}: ${text.slice(0, 300)}`);
      lastError = new Error(`${path} answered HTTP ${response.status}`);
    } catch (error) {
      if (error instanceof StructureChanged) throw error;
      lastError = error;
    }
    await sleep(attempt * 10_000);
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

const stamp = () => new Date().toISOString().slice(11, 19);

async function main() {
  if (!DRY_RUN && (!OWC_URL || !TOKEN)) throw new Error("Set OWC_URL and PULL_INGEST_TOKEN, or DRY_RUN=true.");

  let runId = process.env.RUN_ID ? Number(process.env.RUN_ID) : undefined;
  const startedAt = new Date().toISOString();
  let rows: ApplicationRow[] = [];
  let failures: Failure[] = [];
  let resolved: string[] = [];
  let updates: { application_number: number; status: string; link: string | null; comments: string | null; issued_date: string | null }[] = [];
  let checked: number[] = [];
  let monthsComplete: number[] = [];
  let log = "";
  let found = 0;
  let failed = 0;
  let requests = 0;
  const say = (line: string) => {
    console.log(line);
    log += `${stamp()} ${line}\n`;
  };

  const report = async (status: string, message?: string) => {
    if (DRY_RUN) {
      rows = [];
      updates = [];
      checked = [];
      failures = [];
      resolved = [];
      log = "";
      return;
    }
    const result = await site("/api/pulls/ingest", {
      method: "POST",
      body: JSON.stringify({
        run: {
          id: runId,
          worker: "applications",
          trigger: TRIGGER,
          status,
          started_at: startedAt,
          finished_at: status === "running" ? undefined : new Date().toISOString(),
          new_count: found,
          failed_count: failed,
          message,
          log_append: log || undefined,
        },
        refresh: REFRESH,
        applications: rows,
        errors: failures,
        resolved,
        updates,
        checked,
        months_complete: monthsComplete,
      }),
    });
    runId = result.run_id;
    if (process.env.RUN_ID_FILE && runId) writeFileSync(process.env.RUN_ID_FILE, String(runId));
    rows = [];
    updates = [];
    checked = [];
    monthsComplete = [];
    failures = [];
    resolved = [];
    log = "";
    // Said after the log is cleared, so the line reaches the site with the next report.
    if (typeof result.concurrency === "number" && clampConnections(result.concurrency) !== allowedConnections) {
      allowedConnections = clampConnections(result.concurrency);
      say(`using up to ${allowedConnections} connection${allowedConnections === 1 ? "" : "s"} to LDA`);
    }
  };

  /** Fetches one number. Returns "found", "missing" or "failed". */
  let failuresInARow = 0;
  const foundDates = new Map<number, string>();
  const pull = async (appNo: number) => {
    requests++;
    try {
      const row = await fetchApplication(appNo);
      failuresInARow = 0;
      if (row.application_date) foundDates.set(appNo, row.application_date);
      rows.push(row);
      resolved.push(String(appNo));
      found++;
      if (DRY_RUN) {
        console.log(JSON.stringify({ ...row, full_name: "***", father_name: "***", identity_card: "***" }));
      }
      say(`saved ${appNo}`);
      return "found";
    } catch (error) {
      if (error instanceof NoData) {
        failuresInARow = 0;
        return "missing";
      }
      failed++;
      const detail = error instanceof Error ? error.message : String(error);
      const reason =
        error instanceof Incomplete ? "Incomplete at LDA" : error instanceof StructureChanged ? "Unexpected response" : "Request failed";
      failures.push({ target: String(appNo), reason, detail });
      say(`failed ${appNo}: ${detail}`);
      // One bad answer is recorded and skipped; a long unbroken run of them means LDA has changed or is blocking.
      if (++failuresInARow >= 15) {
        throw new StructureChanged(`15 requests in a row failed; the last said: ${detail}`);
      }
      return "failed";
    } finally {
      await sleep(DELAY_MS);
    }
  };

  /**
   * Called after a long run of unknown numbers. Returns "end" when the month really has
   * ended, or "retry" when the first unknown number turns out to exist. Stops the run if a
   * number LDA returned before is now reported unknown, since its answers cannot be trusted.
   */
  const confirmEnd = async (lastGood: number, firstMiss: number): Promise<"end" | "retry"> => {
    await sleep(60_000);
    if (lastGood > 0) {
      try {
        await fetchApplication(lastGood);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new StructureChanged(
          `LDA no longer returns ${lastGood}, which it returned before (${detail}). Stopping so the month is not cut short.`,
        );
      }
      await sleep(DELAY_MS);
    }
    try {
      await fetchApplication(firstMiss);
      return "retry";
    } catch (error) {
      if (error instanceof NoData) return "end";
      return "retry";
    } finally {
      await sleep(DELAY_MS);
    }
  };

  try {
    await report("running");
    const explicit = (process.env.APP_NUMBERS ?? "").split(/[\s,;]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (MODE === "update") {
      // update.py's job: ask LDA about unfinished applications and record the ones now decided.
      const limit = Number(process.env.LIMIT ?? 25000);
      const numbers: number[] = explicit.length
        ? explicit
        : DRY_RUN
          ? []
          : (await site(`/api/pulls/work?mode=update&limit=${limit}`)).update;
      say(`${numbers.length} unfinished applications to compare with LDA`);
      let decided = 0;
      let unchanged = 0;
      let unavailable = 0;
      let hardFailures = 0;
      const checkOne = async (appNo: number) => {
        requests++;
        try {
          const row = await fetchApplication(appNo);
          hardFailures = 0;
          checked.push(appNo);
          const status = (row.status ?? "").trim();
          if (status && !UNFINISHED.includes(status.toLowerCase())) {
            updates.push({
              application_number: appNo,
              status,
              link: row.link,
              comments: row.comments,
              issued_date: row.issued_date,
            });
            decided++;
            found = decided;
            if (DRY_RUN) console.log(`${appNo}: ${status}, decided ${row.issued_date?.slice(0, 10) ?? "no date"}`);
          } else {
            unchanged++;
          }
        } catch (error) {
          if (error instanceof NoData || error instanceof Incomplete) {
            // LDA cannot supply this one now; move it to the back of the queue without raising an error.
            hardFailures = 0;
            unavailable++;
            failed = unavailable;
            checked.push(appNo);
          } else {
            const detail = error instanceof Error ? error.message : String(error);
            say(`could not check ${appNo}: ${detail}`);
            if (++hardFailures >= 15) throw new StructureChanged(`15 requests in a row failed; the last said: ${detail}`);
          }
        }
        await sleep(DELAY_MS);
      };
      for (let index = 0; index < numbers.length && requests < MAX_REQUESTS; ) {
        const batch = numbers.slice(index, index + connections());
        index += batch.length;
        await Promise.all(batch.map(checkOne));
        if (checked.length >= BATCH) {
          if (requests % 1000 < BATCH) say(`${requests} compared: ${decided} decided, ${unchanged} still unfinished, ${unavailable} unavailable`);
          await report("running");
        }
      }
      say(`done: ${requests} compared, ${decided} decided, ${unchanged} still unfinished, ${unavailable} unavailable at LDA`);
      await report("succeeded");
      return;
    }

    const months = parseMonths(process.env.MONTHS ?? "");
    type Month = {
      prefix: number;
      first: number;
      last: number;
      existing: number[];
      latest?: string | null;
      complete?: boolean;
    };
    const work: { retry: number[]; months: Month[] } = explicit.length
      ? { retry: explicit, months: [] }
      : DRY_RUN
        ? { retry: [], months: months.map((prefix) => ({ prefix, first: prefix * 100000 + 1, last: prefix * 100000 + 99999, existing: [] })) }
        : await site(
            `/api/pulls/work?mode=${MODE}${months.length ? `&months=${months.join(",")}` : ""}${RECHECK ? "&recheck=1" : ""}`,
          );

    say(`${work.retry.length} listed numbers, ${work.months.length} months to scan`);
    for (let index = 0; index < work.retry.length && requests < MAX_REQUESTS; ) {
      const batch = work.retry.slice(index, index + connections());
      index += batch.length;
      await Promise.all(
        batch.map(async (appNo) => {
          if ((await pull(appNo)) === "missing") {
            failed++;
            failures.push({ target: String(appNo), reason: "No data", detail: "LDA does not know this number" });
          }
        }),
      );
      if (rows.length + failures.length >= BATCH) await report("running");
    }

    // Numbers run from 1 within each month with only small gaps, so a month is scanned
    // upward, skipping what the database already has, until a long run of unknown numbers.
    for (const month of work.months) {
      const existing = new Set(month.existing);
      const highest = month.existing.length ? Math.max(...month.existing) : 0;
      // A month whose end was confirmed earlier cannot grow; only numbers missing below its
      // highest stored one are requested, which avoids about a hundred probes past the end.
      const upTo = month.complete && highest ? highest : month.last;
      say(
        month.complete && highest
          ? `month ${month.prefix}: end already confirmed, ${existing.size} stored; checking gaps only`
          : `month ${month.prefix}: ${existing.size} already stored, scanning from ${month.first}`,
      );
      let misses = 0;
      let firstMiss = 0;
      let lastGood = highest;
      let rechecks = 0;
      let doubts = 0;
      let latest: string | null = month.latest ?? null;
      let foundHere = 0;
      let appNo = month.first;
      let endConfirmed = false;
      while (appNo <= upTo && requests < MAX_REQUESTS) {
        // Take the next few numbers that are not stored and request them side by side.
        // Outcomes are then read in number order, so the stop rule works as it does one at a time.
        const width = connections();
        const order: { n: number; stored: boolean }[] = [];
        const batch: number[] = [];
        let cursor = appNo;
        while (batch.length < width && cursor <= upTo) {
          const stored = existing.has(cursor);
          order.push({ n: cursor, stored });
          if (!stored) batch.push(cursor);
          cursor++;
        }
        const outcomes = new Map<number, string>();
        await Promise.all(batch.map(async (n) => outcomes.set(n, await pull(n))));
        appNo = cursor;

        for (const { n, stored } of order) {
          const outcome = stored ? "stored" : outcomes.get(n);
          if (outcome === "stored") {
            misses = 0;
          } else if (outcome === "found") {
            misses = 0;
            foundHere++;
            existing.add(n);
            lastGood = Math.max(lastGood, n);
            const date = foundDates.get(n);
            foundDates.delete(n);
            if (date && (!latest || date > latest)) latest = date;
          } else if (outcome === "missing" && n > highest) {
            // Gaps below a stored number are probed again whenever the month is scanned.
            if (misses === 0) firstMiss = n;
            misses++;
          }
        }

        if (misses >= MAX_MISSES) {
          // LDA has been seen answering "invalid" for valid numbers for a while. Before
          // accepting this as the end of the month, check a number known to be good.
          const verdict = await confirmEnd(lastGood, firstMiss);
          if (verdict === "end") {
            // Second, independent check: a finished month's last application should be
            // dated near its end, and the current month's near today.
            const doubt = endLooksEarly(month.prefix, latest);
            if (!doubt) {
              endConfirmed = true;
              break;
            }
            if (++doubts > 2) {
              failed++;
              failures.push({ target: `month ${month.prefix}`, reason: "Month may be incomplete", detail: doubt });
              say(`month ${month.prefix}: accepted as finished with doubt: ${doubt}`);
              break;
            }
            say(`month ${month.prefix}: ${MAX_MISSES} unknown numbers, but ${doubt}; trying again in 5 minutes`);
            await sleep(300_000);
          } else {
            if (++rechecks > 5) throw new StructureChanged(`month ${month.prefix}: LDA keeps changing its answers; stopping`);
            say(`month ${month.prefix}: ${firstMiss} is valid after all; scanning again from there`);
          }
          appNo = firstMiss;
          misses = 0;
        }
        if (rows.length + failures.length >= BATCH) await report("running");
      }
      // Remember a finished month once its end has passed both checks.
      if (endConfirmed && monthIsOver(month.prefix)) monthsComplete.push(month.prefix);
      say(`month ${month.prefix}: ${foundHere} new${endConfirmed && monthIsOver(month.prefix) ? "; end confirmed" : ""}`);
      await report("running");
    }

    if (requests >= MAX_REQUESTS) say(`request limit of ${MAX_REQUESTS} reached; the next run continues`);
    say(`done: ${found} saved, ${failed} failed, ${requests} requests`);
    await report(failed ? "partial" : "succeeded");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    say(`stopped: ${message}`);
    await report("failed", message).catch((reportError) => console.error(reportError));
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("pull.mts")) {
  await main();
}
