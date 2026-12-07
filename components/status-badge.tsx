import { cn } from "@/lib/utils";

const STYLES: Record<string, string> = {
  queued: "border-border text-muted-foreground",
  running: "border-amber-700 text-amber-300",
  succeeded: "border-green-800 text-green-300",
  resolved: "border-green-800 text-green-300",
  partial: "border-red-800 text-red-300",
  failed: "border-red-800 text-red-300",
  open: "border-red-800 text-red-300",
};

export default function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs capitalize whitespace-nowrap",
        STYLES[status] ?? STYLES.queued,
      )}
    >
      {status}
    </span>
  );
}
