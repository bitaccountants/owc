# OWC server rebuild, application recovery and attachment viewer
Review draft · 6 December 2026

## Outcome and current evidence

Serve the OWC application over HTTPS at `owc.jutt.family`. Use the personal SSH profile for `ws.jutt.family`. Keep applications in PostgreSQL and give authorised users an attachment viewer. Deliver two TypeScript workers, one for LDA application records (md.py) and one for attachment discovery and archiving (dw.py).

The SSH alias exists. The host, DNS, running services and live databases still need inspection. The local OWC checkout contains the applications API and UI with uncommitted work. The public GitHub default branch has a different application base and an authentication-only Prisma schema. The existing draft attachment worker targets a branch on that public repository. Select the application baseline and a private file destination before deploying or running either worker.

The 6 December dump contains 791,414 rows and 791,337 distinct application numbers in public."Applicantion". The monthly folders contain 48,976 distinct numbers in data-*.csv files. Of those, 29,399 are absent from this dump, starting at 250800004. The saved June md.py targets "Applicantion" and the July copy already targets "application". The dump has no "application" table. These figures establish a baseline for reconciliation. A live source may already hold some of these rows or additional applications.

## Source register and current layout

Locations below identify the inputs for an operator who already has access. The Dropbox paths start at the account root. Windows paths use the operator's profile directory. Only the report and implementation code belong in the public repository.

| Location | Contents and use |
|---|---|
| `%USERPROFILE%/Downloads/LDA_20261206_0300.sql.gz` | PostgreSQL baseline. Restore a copy into staging and retain the compressed original. It includes authentication tables as well as application rows. |
| `Dropbox:/MBS-Desk/LDA project/{YYYYMon}/md.py` | A script per monthly working directory, January 2025 through February 2026. Compare the June, July and February 2026 versions when porting. |
| `Dropbox:/MBS-Desk/LDA project/{YYYYMon}/data/data-<number>.csv` | A single captured application. These files supplied the identifiers for the monthly comparison. Validate the row itself during import. |
| `Dropbox:/MBS-Desk/LDA project/{YYYYMon}/data/error-<number>.csv`, `errors.csv`, `scraper.log` | Per-number markers and run diagnostics. The month scanner regards both success files and error markers as processed. Some failures appear only in the central log. |
| `{YYYYMon}/missing_applications.csv`, `to-be-inserted-db.csv`, `retry/`, `dry-run-data/` | Relative to the monthly directory. Respectively, a candidate worklist, the output of a database comparison at run time, optional retry inputs and a dry-run location. Their existence depends on the run mode. |
| `Dropbox:/MBS-Desk/LDA project/local.sqlite3` and its October 2025 conflicted copy | Independent application datasets. A comparison can be useful for provenance; bulk importing them into the monthly recovery would change the agreed scope. The later script can point to a particular database via `LOCAL_SQLITE_PATH`. |
| `Dropbox:/MBS-Desk/LDA project/latest data/` | Historical exports and another set of scraper files. Excluded from the agreed monthly count. |
| `Dropbox:/MBS-Desk/lda-attachments/dw.py` and `README.md` | Python crawler and its operating notes. The authoritative table definitions are in the script's `SCHEMA` block. |
| `Dropbox:/MBS-Desk/lda-attachments/dfps.db`, `dfps.db-wal`, `dfps.db-shm` | Attachment catalogue and SQLite sidecar files. Obtain a consistent snapshot from the writer or a known consistent backup before migration. |
| `Dropbox:/MBS-Desk/lda-attachments/downloads/` | Previously downloaded bytes. Match the source-relative path to each catalogue entry and verify the file before registering it as available. |
| `Dropbox:/MBS-Desk/lda-attachments/DFPS_full.csv`, `DFPS_delta.csv`, `DFPS_downloads.csv` | Full export, changes and attempt log respectively. Useful for investigating differences between the catalogue and the files on disk. |
| `%USERPROFILE%/.ssh/config` | Personal OpenSSH profile containing the requested host alias. Credentials stay on the operator's device or in the approved deployment secret store. |

### Repository baselines

| Baseline | Files to inspect | Why it matters |
|---|---|---|
| Local `owc` checkout | `app/api/applications/route.ts`, `components/applications-table.tsx`, `app/(root)/page.tsx` | Existing application search and display. The route and table have uncommitted changes. Preserve and review those changes before selecting the production baseline. |
| Local database and authentication | `prisma/schema.prisma`, `prisma/migrations/20250805142901_init/migration.sql`, `lib/auth.ts`, `lib/prisma.ts` | The local Prisma application model maps to the later snake_case table. Verify migrations against a staging restore before using them on an existing database. |
| Local packaging and releases | `Dockerfile`, `.github/workflows/version-release.yml`, `.github/workflows/build-deploy-on-release.yml` | Starting points for a versioned application image. Actual host deployment and routing are pending discovery. |
| Public GitHub `main` inspected for this review | Commit `19d7f5f69931fe83eb7b42416f2751945910d904`, particularly `prisma/schema.prisma` | The checked-in schema at this revision has authentication models but no application model. Publishing this branch alone would not reproduce the local OWC application. |
| Draft PR #1 | `workers/lda-attachments/archive.mts`, `workers/lda-attachments/README.md`, `.github/workflows/lda-attachments.yml` | Manual TypeScript attachment crawler. It currently writes files and a JSON catalogue into a branch on the same repository. The default file limit is 20 MiB. The production database, existing-file import, private archive and viewer are proposals. |

### What the monthly comparison established

The unit counted was a distinct number extracted from a successful detail filename. A match means that number occurs in the dump. Field equality, live coverage and attachment availability require separate checks.

| Source folder | Distinct detail files | Present in dump | Absent from dump |
|---|---:|---:|---:|
| 2025Jan | 2,615 | 2,615 | 0 |
| 2025Feb | 2,980 | 2,980 | 0 |
| 2025Mar | 2,479 | 2,479 | 0 |
| 2025Apr | 2,446 | 2,446 | 0 |
| 2025May | 3,205 | 3,205 | 0 |
| 2025Jun | 2,807 | 2,807 | 0 |
| 2025Jul | 3,042 | 3,042 | 0 |
| 2025Aug | 3,391 | 3 | 3,388 |
| 2025Sep | 3,716 | 0 | 3,716 |
| 2025Oct | 6,854 | 0 | 6,854 |
| 2025Nov | 5,791 | 0 | 5,791 |
| 2025Dec | 4,479 | 0 | 4,479 |
| 2026Jan | 3,596 | 0 | 3,596 |
| 2026Feb | 1,575 | 0 | 1,575 |
| **Total** | **48,976** | **19,577** | **29,399** |

January–June copies of `md.py` query and insert into `"Applicantion"`. July switches to `"application"`. The latest application date in the supplied dump is 1 August 2025. A December backup can therefore restore successfully and still be missing the later records. A reconciliation report should show both target tables separately until the canonical dataset is agreed.

### Input contract for the TypeScript port

The monthly folder is an operating context. `Path.cwd()` selects the output directory, and `--month` independently selects a range. For example, `feb26` generates candidates 260200000–260299999. Files for unsuccessful attempts can suppress repeat attempts in the Python month scan. Carry forward their outcome and provide an explicit retry policy. A filename on the worklist is insufficient evidence of a valid application.

The CSV is positional. Bind its columns by this order before converting to the canonical database model.

| Position | CSV field | Position | CSV field |
|---:|---|---:|---|
| 1 | application_number | 8 | identity_card |
| 2 | type | 9 | full_name |
| 3 | application_date | 10 | father_name |
| 4 | due_date | 11 | comments |
| 5 | property_number | 12 | issued_date |
| 6 | block | 13 | status |
| 7 | society | 14 | link |

Keep identity and property identifiers as strings. Compare the leading CSV number to its filename, preserve quoted commas in comments and retain the source representation for dates where the converted value is ambiguous. Record the parser version and row hash. Future status changes should have an explicit refresh policy separate from the initial missing-row import.

The newer Python flow saves a successful CSV before attempting PostgreSQL. With `--skip-db` it stops there. A PostgreSQL failure can remove the just-written file, while a subsequent SQLite failure can leave PostgreSQL successful. Consequently, a source directory, application SQLite database and PostgreSQL snapshot can each have different coverage even for the same run.

## 1. Confirm the host, app and recovery baseline

After plan approval, perform a read-only SSH inventory. Identify the OS, host role, reverse proxy, container runtime, mounted volumes, disk capacity, existing OWC services, PostgreSQL versions and database names, backup jobs and DNS routing. Record configuration names and deployment paths without copying secret values into the report. Identify who owns the DNS zone and whether the service will use a public ingress, tunnel or private network.

Compare the local checkout, its uncommitted changes, the remote default branch and the draft worker. Build from a named commit on an isolated branch, incorporating the approved applications UI and preserving the user's work. Inspect the live schema and auth configuration before choosing whether to retain or replace identity tables. Inventory source row counts, date coverage and uniqueness on both application tables wherever present. Identify active writers ahead of cutover.

**Before provisioning,** agree the target machine, code baseline, data sources and access rules. Provision a parallel stack and separate volumes by default. A whole-machine rebuild requires a separate decision on other services and recovery. Take a database backup and snapshot relevant volumes and configuration, then restore them in isolation before production changes.

## 2. Restore and reconcile applications

1. Restore the gzip dump into a new, isolated PostgreSQL database. Preserve the original dump and legacy row IDs. Load live extracts and monthly files into separately identified staging tables. Keep the separate application SQLite dataset out of this import unless explicitly selected.
2. Map legacy quoted column names and later snake_case fields into one canonical application model. Preserve source application number, original identifiers and timestamps. Treat national ID and property numbers as text. Parse the original 14-column CSV with a CSV parser that supports quoting, multiline fields, date variants, empty values and link fields. Record source path and hash. Check that the filename number matches the first field. Quarantine malformed or ambiguous rows.
3. Reconcile the 77 excess legacy rows before adding a unique constraint on application number. Consolidate exact duplicates while retaining provenance. Surface conflicting versions for review, including changed status or comments. Preserve established application IDs and dependent links where required.
4. Distinguish records already in the target, new records, conflicting values and rejected inputs. Insert missing applications in transactions with a unique application-number key after deduplication. Leave existing values intact on the first import unless an update policy is agreed. Record a batch ID and source evidence for every inserted record.
5. If starting solely from the dump, a complete valid import of the currently identified monthly files would yield **820,736 distinct application numbers**. Recalculate against a live baseline if one exists. Publish counts by month and source, plus exception numbers and reasons. Repeat the same import and verify zero new rows.

## 3. Port md.py to a TypeScript application worker

Implement a Node.js worker with explicit commands for importing saved CSVs, checking database coverage, collecting new records and retrying failures. Deliver offline import and comparison first. These can recover historical records without querying LDA again. Keep collection separate so an upstream website change cannot block recovery.

| Python behaviour | Planned TypeScript behaviour |
|---|---|
| Working directory and --month are independent | Set the data root and month explicitly. Read the existing YYYYMon/data/data-<number>.csv layout, preserve source paths, and validate the YYMM plus five-digit number convention for monthly collections. |
| --app-no, --app-no-csv and --month | Support individual IDs, supplied lists and bounded month runs. Month mode has up to 100,000 candidates. Persist progress, respect request delays and resume without starting the month again. |
| data-*.csv, error-*.csv and missing_applications.csv | Track valid records, terminal no-data results, transient errors and unprocessed candidates separately. Reproduce the existing selection rules in compatibility mode. A worklist alone never establishes that an application exists. |
| HTTP, browser and auto fetch modes | Port current JSON parsing, legacy HTML parsing, challan/link handling and the browser-rendered fallback. Preserve the 14-field mapping. Use HTTP first in auto mode, bound retries and stop a run on an unexpected page structure. |
| --db-check and --skip-db | Compare successful records with an explicitly configured target schema. Provide capture-only and read-only comparison modes. Produce a per-month list of missing numbers. |
| Local SQLite and remote PostgreSQL sync | Keep SQLite as an explicitly selected source or destination if still needed. The later Python version supports CSV-to-SQLite and missing-row SQLite-to-PostgreSQL jobs. Confirm whether either is required in production. |
| Dry run, retry and interruption | Preview counts and rejected rows, distinguish retryable failures, and checkpoint completed work. Record application number and run status in routine logs without copying personal details. |

Use sanitised fixtures from early and late monthly outputs, malformed CSV, no-data, legacy HTML and current API responses. Compare Python and TypeScript field values, candidate selection, date parsing and link extraction. Document intentional differences, especially around file deletion after a database error. Preserve a captured source record through a database failure and retry its import. Run a small bounded live collection after approval before enabling a schedule.

## 4. Add the PostgreSQL attachment schema and import existing files

Use a PostgreSQL schema such as `lda_attachment`. Base the migration on the actual `dfps.db` schema and a consistent SQLite snapshot including committed changes in its WAL. The attachment crawler database and the application SQLite database serve different purposes.

| Proposed table | Purpose |
|---|---|
| directories | Source directory URL, listing signature and last-seen time. |
| items | Unique source URL, relative path, parent directory, name, type, source size and modification metadata, row signature and last-seen time. |
| versions | Item, content hash, byte count, media type, private storage locator and immutable version reference. Keep version-specific watermark text, OWC number, scan status and scan time. |
| download_attempts | Attempt time, item, outcome, bytes and retry/error reason. |
| application_attachments | Application and attachment version associations, evidence and review state. Index application number and support lookup in either direction. |

Import legacy catalogue entries and inventory the existing Dropbox downloads separately from new crawls. Match files by source-relative path and verify their bytes. Classify missing files, unmatched downloads, identical content, and historical -old copies. Preserve any ambiguous history for review. Upload each verified file to the approved private storage, verify retrieval and checksum, then mark that version available. Use watermark application numbers as link evidence. Record unmatched or conflicting numbers for review.

Adapt the draft TypeScript attachment worker so it can use the same PostgreSQL catalogue and private storage. A first production run must recognise the backfilled files. Make storage writes retryable and idempotent, and reconcile uploaded files if a database transaction fails. If GitHub is selected for file storage, use a **separate private data repository**, immutable commit references and server-side credentials. Measure the archive size, largest files and change rate first. Private object storage is my preferred default for a growing PDF collection.

## 5. Add the viewer to the application

Add an Attachments section to the application detail page. List filename, available versions, date and watermark match status. Open PDFs inline with paging, zoom and download. Preview supported images and offer a download for other formats. Serve exact version bytes via an authenticated endpoint with range support for large PDFs, or issue a short-lived authorised storage URL. Apply the same access rules to direct file requests, version history and downloads as to the parent application. Keep raw private storage credentials out of the browser. Provide explicit states for missing files and unmatched watermarks.

Test a real permitted attachment, historical version, multi-page PDF, unsupported type, missing bytes, unmatched record and denied direct request. Verify that the file shown belongs to the selected application and that a download has the archived checksum.

## 6. Deploy, cut over and operate

Run the web app, PostgreSQL and the workers as independently deployable services alongside the current stack. Use the host's existing deployment convention after inspection. Expose the web app through the reverse proxy with TLS at owc.jutt.family. Keep database and worker interfaces private. Store runtime credentials outside the repository. A GitHub workflow can publish a versioned image; a server-side job with local database access can carry out imports without exposing PostgreSQL to GitHub runners.

Rehearse the restore, import, attachment backfill and viewer in staging. Agree a cutover window. Pause or account for active writers, capture the final delta, verify counts, test authentication and preview, then switch routing. Keep the previous service and database available through the acceptance window. If rollback is needed after new writes, preserve and reconcile those writes before reverting the route.

Schedule collection only after cadence and retry policies are agreed. Monitor failed jobs, last successful crawl, unresolved links, backup age, disk use and archive integrity. Back up both PostgreSQL and attachment storage, record the app image version and test restoring an application with its attachment end to end.

## Decisions for review

1. Reuse the existing host for an isolated OWC stack, provision a replacement host, or rebuild the whole machine?
2. Which codebase and user accounts should be carried forward? Is the local applications UI the intended starting point?
3. Which PostgreSQL instance is authoritative, and is its later application table available? Should the first import add missing rows only? Is ongoing SQLite interoperability required?
4. Who may sign in, view applicant details and download attachments? Should registration be invitation-only?
5. Where should private file bytes live, and which existing copies are authoritative when they differ?
6. What collection schedule and cutover downtime are acceptable, and who manages DNS for jutt.family?
