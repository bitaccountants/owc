"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Pagination, PaginationContent, PaginationItem } from "@/components/ui/pagination";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PAGE_SIZES } from "@/lib/paging";
import { cn } from "@/lib/utils";

const number = new Intl.NumberFormat("en-GB");

/**
 * The bar under every list: page and total on the left, page size and Previous / page / Next on
 * the right, laid out as on the Applications page. Page and size travel in the address, so a page
 * can be linked to and the other filters on it are kept.
 */
export default function TablePager({
  page,
  pages,
  total,
  pageSize,
  pageParam = "page",
  sizeParam = "size",
}: {
  page: number;
  pages: number;
  total: number;
  pageSize: number;
  /** Names for the address, for a page with more than one list. */
  pageParam?: string;
  sizeParam?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const href = (target: number, size = pageSize) => {
    const query = new URLSearchParams(searchParams.toString());
    if (target > 1) query.set(pageParam, String(target));
    else query.delete(pageParam);
    if (size !== PAGE_SIZES[0]) query.set(sizeParam, String(size));
    else query.delete(sizeParam);
    const text = query.toString();
    return text ? `${pathname}?${text}` : pathname;
  };

  const step = (target: number, label: string, icon: React.ReactNode, iconFirst: boolean) => {
    const disabled = target < 1 || target > pages;
    const content = (
      <>
        {iconFirst && icon}
        <span className="hidden sm:block">{label}</span>
        {!iconFirst && icon}
      </>
    );
    const className = cn(buttonVariants({ variant: "ghost", size: "default" }), "gap-1 px-2.5");
    return disabled ? (
      <span aria-disabled="true" className={cn(className, "pointer-events-none opacity-50")}>
        {content}
      </span>
    ) : (
      <Link href={href(target)} aria-label={`Go to ${label.toLowerCase()} page`} className={className} scroll={false}>
        {content}
      </Link>
    );
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="text-sm text-muted-foreground">
        Page {number.format(page)} of {number.format(pages)} (Total {number.format(total)})
      </div>
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2">
          <span className="text-sm">Results per page</span>
          <Select
            value={String(pageSize)}
            onValueChange={(value) => router.push(href(1, Number(value)), { scroll: false })}
          >
            <SelectTrigger className="w-20">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Pagination className="mx-0 w-auto">
          <PaginationContent>
            <PaginationItem>{step(page - 1, "Previous", <ChevronLeftIcon />, true)}</PaginationItem>
            <PaginationItem>
              <span aria-current="page" className={buttonVariants({ variant: "outline", size: "icon" })}>
                {number.format(page)}
              </span>
            </PaginationItem>
            <PaginationItem>{step(page + 1, "Next", <ChevronRightIcon />, false)}</PaginationItem>
          </PaginationContent>
        </Pagination>
      </div>
    </div>
  );
}
