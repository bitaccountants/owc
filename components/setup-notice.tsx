export default function SetupNotice() {
  return (
    <div className="rounded-lg border border-amber-700 px-4 py-3 text-sm text-amber-200">
      Pull history is not available yet: the <code className="font-mono">pull_run</code> and{" "}
      <code className="font-mono">pull_error</code> tables are missing. Apply the{" "}
      <code className="font-mono">20261206160000_pull_runs</code> migration to enable runs, errors and retries.
    </div>
  );
}
