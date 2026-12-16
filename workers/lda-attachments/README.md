# LDA attachment worker

In GitHub Actions, select **Archive LDA attachments** and then **Run workflow**. Supply the root URL of the source site's Apache table-style directory index. The workflow needs permission to push to the `lda-attachments` branch. The first run creates that branch and binds it to the supplied source URL. Archived documents have the same visibility as the repository.

Open the repository's `lda-attachments` branch to browse or download files under `attachments/`. Search `catalogue.json` for a source URL, filename or PDF watermark OWC number. To retrieve a previous version, open the attachment's Git history and select the desired revision.

The worker follows same-origin subdirectories to depth 10, waits 500 ms between requests, and retries failed requests up to three attempts. The default download limit is 20 MiB per file. Files with matching listing size and modification text are skipped on subsequent runs. Select **force** to check the bytes when the source metadata is unreliable. A failed download preserves the prior version and is retried on the next matching run. Successful downloads and catalogue updates are published together. Files removed upstream stay in the archive.

PDF entries include the most common matching page watermark, or a scan status of `NO_MATCH` or `ERROR`. A forced run can repeat the scan. This worker uses the Git catalogue in place of the Python utility's SQLite database and CSV logs.
