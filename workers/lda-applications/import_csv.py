"""Imports application records that md.py already saved to Dropbox.

Each monthly folder holds data/data-<number>.csv, one 14-column row per application.
The rows are sent to the OWC site, which inserts only numbers it does not have yet.
Standard library only; runs on the GitHub runner.

Environment:
  DROPBOX_APP_KEY, DROPBOX_REFRESH_TOKEN   Dropbox app credentials (read-only)
  DROPBOX_BASE      folder holding the monthly folders (default "/MBS-Desk/LDA project")
  FOLDERS           comma-separated monthly folders, e.g. "2025Aug,2025Sep"
  OWC_URL, PULL_INGEST_TOKEN               where to report
  RUN_ID            existing OWC run to report into (optional)
  RUN_ID_FILE       file to note the run id in (optional)
  DRY_RUN           "true" parses and counts without reporting
"""
import csv
import io
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

BASE = os.environ.get("DROPBOX_BASE", "/MBS-Desk/LDA project").rstrip("/")
FOLDERS = [f.strip() for f in os.environ.get("FOLDERS", "").split(",") if f.strip()]
OWC_URL = os.environ.get("OWC_URL", "").rstrip("/")
TOKEN = os.environ.get("PULL_INGEST_TOKEN", "")
DRY_RUN = os.environ.get("DRY_RUN") == "true"
BATCH = 500
NAME = re.compile(r"^data-(\d+)\.csv$")
COLUMNS = ["application_number", "type", "application_date", "due_date", "property_number", "block",
           "society", "identity_card", "full_name", "father_name", "comments", "issued_date", "status", "link"]
LIMITS = {"type": 100, "identity_card": 50, "full_name": 200, "father_name": 200,
          "property_number": 2000, "block": 2000, "society": 2000, "comments": 20000, "status": 2000, "link": 4000}

run_id = int(os.environ["RUN_ID"]) if os.environ.get("RUN_ID") else None
started_at = datetime.now(timezone.utc).isoformat()
log_buffer = []
counts = {"read": 0, "new": 0, "rejected": 0}


def say(line):
    stamped = f"{datetime.now(timezone.utc).strftime('%H:%M:%S')} {line}"
    print(stamped, flush=True)
    log_buffer.append(stamped)


def http(url, data=None, headers=None, timeout=300, method="POST"):
    request = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    return urllib.request.urlopen(request, timeout=timeout)


def dropbox_token():
    body = urllib.parse.urlencode({
        "grant_type": "refresh_token",
        "refresh_token": os.environ["DROPBOX_REFRESH_TOKEN"],
        "client_id": os.environ["DROPBOX_APP_KEY"],
    }).encode()
    with http("https://api.dropbox.com/oauth2/token", body) as response:
        return json.load(response)["access_token"]


def api_arg(value):
    # The header must be ASCII; json.dumps escapes everything else.
    return json.dumps(value)


MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]


def stored_numbers(folder):
    """Numbers the site already holds for a folder such as "2025Oct", so their files can be skipped."""
    match = re.fullmatch(r"(\d{4})([A-Za-z]{3})", folder)
    if DRY_RUN or not match or match.group(2).lower() not in MONTHS:
        return set()
    prefix = int(match.group(1)[2:]) * 100 + MONTHS.index(match.group(2).lower()) + 1
    with http(f"{OWC_URL}/api/pulls/work?months={prefix}", None,
              {"Authorization": f"Bearer {TOKEN}"}, 120, "GET") as response:
        months = json.load(response)["months"]
    return set(months[0]["existing"]) if months else set()


def folder_files(token, path, skip):
    """Yields (name, bytes) for every data-*.csv in a Dropbox folder whose number is not in `skip`."""
    wanted = lambda name: NAME.match(name) and int(NAME.match(name).group(1)) not in skip
    try:
        with http("https://content.dropboxapi.com/2/files/download_zip", b"",
                  {"Authorization": f"Bearer {token}", "Dropbox-API-Arg": api_arg({"path": path})}) as response, \
                tempfile.TemporaryFile() as spool:
            while chunk := response.read(1 << 20):
                spool.write(chunk)
            spool.seek(0)
            with zipfile.ZipFile(spool) as archive:
                for info in archive.infolist():
                    name = info.filename.rsplit("/", 1)[-1]
                    if wanted(name):
                        yield name, archive.read(info)
        return
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")[:200]
        if error.code == 409 and "not_found" in detail:
            raise FileNotFoundError(path)
        say(f"{path}: zip download refused (HTTP {error.code} {detail}); reading files one by one")

    cursor, names = None, []
    while True:
        url = "https://api.dropboxapi.com/2/files/list_folder" + ("/continue" if cursor else "")
        body = {"cursor": cursor} if cursor else {"path": path, "limit": 2000}
        with http(url, json.dumps(body).encode(),
                  {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}) as response:
            page = json.load(response)
        names += [entry["name"] for entry in page["entries"] if wanted(entry["name"])]
        if not page["has_more"]:
            break
        cursor = page["cursor"]
    say(f"{path}: {len(names)} files to download")

    def download(name):
        for attempt in range(1, 5):
            try:
                with http("https://content.dropboxapi.com/2/files/download", b"",
                          {"Authorization": f"Bearer {token}",
                           "Dropbox-API-Arg": api_arg({"path": f"{path}/{name}"})}, 60) as response:
                    return name, response.read()
            except (urllib.error.URLError, TimeoutError):
                time.sleep(2 * attempt)
        return name, b""

    with ThreadPoolExecutor(max_workers=8) as pool:
        yield from pool.map(download, names)


def parse_date(value):
    """md.py's lenient date reading; placeholders such as '----' mean no date."""
    text = (value or "").strip()
    if not text or re.fullmatch(r"-+", text):
        return None
    for fmt in ("%d-%b-%y", "%d-%b-%Y", "%d/%m/%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(text.title() if "-" in fmt and "%b" in fmt else text, fmt) \
                .replace(tzinfo=timezone.utc).isoformat()
        except ValueError:
            continue
    try:
        parsed = datetime.fromisoformat(text.replace("T", " "))
        return (parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)).isoformat()
    except ValueError:
        return None


def to_row(name, content):
    number = int(NAME.match(name).group(1))
    text = content.decode("utf-8-sig", "replace")
    rows = [row for row in csv.reader(io.StringIO(text, newline="")) if row]
    if len(rows) != 1:
        raise ValueError(f"{len(rows)} rows, expected 1")
    fields = rows[0]
    if len(fields) != len(COLUMNS):
        raise ValueError(f"{len(fields)} columns, expected {len(COLUMNS)}")
    if fields[0].strip() != str(number):
        raise ValueError("number in the file does not match its name")
    row = {"application_number": number}
    for column, value in zip(COLUMNS[1:], fields[1:]):
        value = value.strip()
        if column in ("application_date", "due_date", "issued_date"):
            row[column] = parse_date(value)
        else:
            row[column] = value[:LIMITS[column]] if value and value != "None" else None
    # A row holding nothing but letter links would show as a blank application.
    if not any(row[column] for column in COLUMNS[1:] if column != "link"):
        raise ValueError("no application details in the file")
    return row


def report(status, applications=(), errors=(), message=None):
    global run_id
    if DRY_RUN:
        log_buffer.clear()
        return 0
    text = "\n".join(log_buffer) + ("\n" if log_buffer else "")
    body = {"run": {"id": run_id, "worker": "applications", "trigger": "manual", "status": status,
                    "started_at": started_at, "new_count": counts["new"], "failed_count": counts["rejected"],
                    "message": message, "log_append": text or None},
            "applications": list(applications), "errors": list(errors)}
    if status != "running":
        body["run"]["finished_at"] = datetime.now(timezone.utc).isoformat()
    body["run"] = {key: value for key, value in body["run"].items() if value is not None}
    payload = json.dumps(body).encode()
    for attempt in range(1, 6):
        try:
            with http(f"{OWC_URL}/api/pulls/ingest", payload,
                      {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"}, 120) as response:
                answer = json.load(response)
            run_id = answer["run_id"]
            if os.environ.get("RUN_ID_FILE"):
                with open(os.environ["RUN_ID_FILE"], "w") as handle:
                    handle.write(str(run_id))
            log_buffer.clear()
            return answer.get("inserted", 0)
        except urllib.error.HTTPError as error:
            if error.code < 500:
                raise RuntimeError(f"site answered HTTP {error.code}: {error.read().decode('utf-8', 'replace')[:300]}")
        except (urllib.error.URLError, TimeoutError):
            pass
        time.sleep(attempt * 10)
    raise RuntimeError("the site did not accept the report")


def main():
    if not FOLDERS:
        raise SystemExit("Set FOLDERS, e.g. FOLDERS=2025Aug,2025Sep")
    if not DRY_RUN and not (OWC_URL and TOKEN):
        raise SystemExit("Set OWC_URL and PULL_INGEST_TOKEN, or DRY_RUN=true")
    say(f"importing saved CSV files from {len(FOLDERS)} folders")
    report("running")
    token = dropbox_token()
    for folder in FOLDERS:
        path = f"{BASE}/{folder}/data"
        read = new = rejected = 0
        batch, errors = [], []
        skip = stored_numbers(folder)

        def flush():
            nonlocal new, batch, errors
            added = report("running", batch, errors)
            new += added
            counts["new"] += added
            batch, errors = [], []

        try:
            for name, content in folder_files(token, path, skip):
                read += 1
                try:
                    batch.append(to_row(name, content))
                except ValueError as problem:
                    rejected += 1
                    counts["rejected"] += 1
                    errors.append({"target": NAME.match(name).group(1), "reason": "Saved CSV rejected",
                                   "detail": f"{folder}/{name}: {problem}"})
                if len(batch) >= BATCH:
                    flush()
        except FileNotFoundError:
            say(f"{folder}: no data folder in Dropbox")
            continue
        flush()
        counts["read"] += read
        say(f"{folder}: {len(skip)} already stored, {read} files read, {new} new, {rejected} rejected")
        report("running")
    say(f"done: {counts['read']} files read, {counts['new']} new, {counts['rejected']} rejected")
    report("partial" if counts["rejected"] else "succeeded")


try:
    main()
except Exception as failure:  # report, then fail the job
    say(f"stopped: {failure}")
    try:
        report("failed", message=str(failure)[:1500])
    finally:
        sys.exit(1)
