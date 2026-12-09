import Link from "next/link";
import { cn } from "@/lib/utils";

export type BarRow = { key: string; label: string; value: number; note?: string; href?: string; active?: boolean };

const number = new Intl.NumberFormat("en-GB");

/** Ranked rows with a bar showing each value against the largest; rows can link to a drill-down. */
export default function BarList({ rows, empty = "Nothing to show." }: { rows: BarRow[]; empty?: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const largest = Math.max(...rows.map((row) => row.value), 1);
  return (
    <ul className="flex flex-col gap-1">
      {rows.map((row) => {
        const body = (
          <>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate" title={row.label}>
                {row.label}
              </span>
              <span className="shrink-0 tabular-nums">
                {number.format(row.value)}
                {row.note && <span className="ml-2 text-xs text-muted-foreground">{row.note}</span>}
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-secondary">
              <div
                className="h-1.5 rounded-full bg-primary"
                style={{ width: `${Math.max((row.value / largest) * 100, row.value ? 1 : 0)}%` }}
              />
            </div>
          </>
        );
        const className = cn("block rounded-md px-2 py-1.5", row.active && "bg-secondary", row.href && "hover:bg-secondary");
        return (
          <li key={row.key}>
            {row.href ? (
              <Link href={row.href} className={className} aria-current={row.active ? "true" : undefined}>
                {body}
              </Link>
            ) : (
              <div className={className}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
