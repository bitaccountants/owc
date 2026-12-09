"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { RunNowButton } from "@/components/pull-buttons";
import SignOutForm from "@/components/sign-out-form";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/applications", label: "Applications" },
  { href: "/types", label: "Types" },
  { href: "/attachments", label: "Attachments" },
  { href: "/runs", label: "Runs" },
  { href: "/errors", label: "Errors" },
];

export default function TopNav({ openErrors }: { openErrors: number }) {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b bg-background px-4 py-3 sm:px-7">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary font-semibold text-primary-foreground">
            O
          </span>
          <span className="text-[15px] font-semibold">OWC</span>
        </Link>
        <nav aria-label="Main" className="flex flex-wrap gap-1">
          {LINKS.map(({ href, label }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:text-foreground",
                  active && "bg-secondary font-medium text-primary hover:text-primary",
                )}
              >
                {label}
                {href === "/errors" && openErrors > 0 && (
                  <span className="rounded-full bg-red-900 px-2 text-xs text-red-100 tabular-nums">
                    {openErrors}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>
      <div className="flex items-center gap-2">
        <RunNowButton />
        <SignOutForm />
      </div>
    </header>
  );
}
