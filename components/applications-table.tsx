"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ldaStatusUrl, resolveLdaLink } from "@/lib/lda-links";
import { identityHref } from "@/lib/identity-links";
import { propertyHref } from "@/lib/property-links";
import {
  ColumnDef,
  SortingState,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
  PaginationLink,
} from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";

interface ApplicationRecord {
  id: number;
  [key: string]: unknown;
}

interface ColumnConfig {
  key: string;
  label: string;
  type?: "date";
}

const baseColumns: ColumnConfig[] = [
  { key: "application_number", label: "Application No" },
  { key: "application_date", label: "Application Date", type: "date" },
  { key: "full_name", label: "Full Name" },
  { key: "identity_card", label: "Identity Card" },
  { key: "property_number", label: "Property No" },
  { key: "block", label: "Block" },
  { key: "society", label: "Society" },
];

const optionalColumns: ColumnConfig[] = [
  { key: "father_name", label: "Father Name" },
  { key: "type", label: "Type" },
  { key: "due_date", label: "Due Date", type: "date" },
  { key: "issued_date", label: "Issued Date", type: "date" },
  { key: "comments", label: "Comments" },
  { key: "status", label: "Status" },
  { key: "link", label: "Link" },
];

const initialFilters = {
  application_number: "",
  full_name: "",
  property_number: "",
  block: "",
  society: "",
  identity_card: "",
};

function toDateInputValue(value: unknown) {
  if (!value) return "";
  try {
    const d = new Date(String(value));
    if (Number.isNaN(d.getTime())) return "";
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  } catch {
    return "";
  }
}

function displayEmpty(value: unknown) {
  return value === null || value === undefined || String(value).trim() === "";
}

function EditableCell({
  id,
  fieldKey,
  label,
  value,
  type,
  onSave,
  display,
}: {
  id: number;
  fieldKey: string;
  label: string;
  value: unknown;
  type?: "date";
  onSave: (id: number, key: string, value: string) => Promise<void>;
  display: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const openEditor = () => {
    setDraft(
      type === "date"
        ? toDateInputValue(value)
        : value === null || value === undefined
          ? ""
          : String(value)
    );
    setOpen(true);
  };

  const closeEditor = () => {
    setOpen(false);
    setSaving(false);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(id, fieldKey, draft);
      toast.success("Updated");
      closeEditor();
    } catch (e) {
      console.error(e);
      toast.error(e instanceof Error ? e.message : "Failed to update");
      setSaving(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) closeEditor();
      }}
    >
      <PopoverAnchor asChild>
        <div
          className="w-full cursor-text rounded-sm px-1 py-0.5 hover:bg-muted/50"
          onDoubleClick={(e) => {
            e.preventDefault();
            openEditor();
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter") openEditor();
          }}
        >
          {display}
        </div>
      </PopoverAnchor>
      <PopoverContent align="start" sideOffset={8} className="w-80">
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="text-sm font-medium">{label}</div>
            <div className="text-xs text-muted-foreground">
              Double-click a cell to edit
            </div>
          </div>

          <Input
            autoFocus
            type={type === "date" ? "date" : "text"}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSave();
              if (e.key === "Escape") closeEditor();
            }}
            disabled={saving}
          />

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={closeEditor}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={saving}
            >
              Save
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default function ApplicationsTable() {
  const [filters, setFilters] = useState(initialFilters);
  const [selectedExtras, setSelectedExtras] = useState<string[]>([]);
  const [data, setData] = useState<ApplicationRecord[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(false);
  // Default: latest application_date first
  const [sorting, setSorting] = useState<SortingState>([
    { id: "application_date", desc: true },
  ]);

  const selectedColumnConfigs = useMemo(() => {
    return [
      ...baseColumns,
      ...optionalColumns.filter((c) => selectedExtras.includes(c.key)),
    ];
  }, [selectedExtras]);

  const saveCell = useCallback(
    async (id: number, key: string, value: string) => {
      const res = await fetch("/api/applications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, key, value }),
      });

      if (!res.ok) {
        const t = await res.text().catch(() => "");
        throw new Error(t || `Failed to update: ${res.status}`);
      }

      const json = await res.json();
      const updated = json.application?.[key];

      setData((prev) =>
        prev.map((row) => (row.id === id ? { ...row, [key]: updated } : row))
      );
    },
    [setData]
  );

  const columns = useMemo<ColumnDef<ApplicationRecord>[]>(() => {
    return selectedColumnConfigs.map((col) => ({
      accessorKey: col.key,
      header: ({ column }) => {
        const sorted = column.getIsSorted();
        return (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(sorted === "asc")}
            className="-ml-2 h-8"
          >
            {col.label}
            {sorted ? (
              sorted === "asc" ? (
                <ArrowUp className="ml-2 h-4 w-4" />
              ) : (
                <ArrowDown className="ml-2 h-4 w-4" />
              )
            ) : (
              <ArrowUpDown className="ml-2 h-4 w-4" />
            )}
          </Button>
        );
      },
      cell: ({ getValue, row }) => {
        const value = getValue<unknown>();

        if (
          col.key === "application_number" &&
          value !== undefined &&
          value !== null
        ) {
          const applicationNumber = String(value);
          return (
            <Button variant="outline" asChild>
              <Link href={`/applications/${applicationNumber}`}>{applicationNumber}</Link>
            </Button>
          );
        }

        if (col.key === "identity_card" && typeof value === "string" && value) {
          const href = identityHref(value);
          if (href) {
            return (
              <Link href={href} className="font-mono underline underline-offset-4" title="All applications under this identity card">
                {value}
              </Link>
            );
          }
        }

        if (col.key === "property_number" && typeof value === "string" && value) {
          const text = (field: string) => (typeof row.original[field] === "string" ? (row.original[field] as string) : null);
          const href = propertyHref({ property_number: value, block: text("block"), society: text("society") });
          if (href) {
            return (
              <Link href={href} className="underline underline-offset-4" title="All applications for this property">
                {value}
              </Link>
            );
          }
        }

        if (col.key === "link" && typeof value === "string" && value) {
          const links = value
            .split(";")
            .map((l) => l.trim())
            .filter(Boolean);
          return (
            <div className="flex flex-col gap-1">
              {links.map((link, index) => {
                const applicationNumber = String(
                  row.original.application_number ?? ""
                );
                const resolved = resolveLdaLink(applicationNumber, link);
                // A working address needs the application number of the row.
                return resolved.href && applicationNumber ? (
                  <a
                    key={index}
                    href={resolved.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {resolved.label}
                  </a>
                ) : (
                  <span key={index} className="text-muted-foreground">
                    {resolved.label}
                  </span>
                );
              })}
            </div>
          );
        }

        const display =
          col.type === "date" && value
            ? (() => {
                try {
                  return new Date(value as string).toLocaleDateString("en-GB");
                } catch {
                  return String(value);
                }
              })()
            : displayEmpty(value)
              ? <span className="text-muted-foreground">{"\u2014"}</span>
              : String(value);

        return (
          <EditableCell
            id={row.original.id}
            fieldKey={col.key}
            label={col.label}
            value={value}
            type={col.type}
            onSave={saveCell}
            display={display}
          />
        );
      },
    }));
  }, [saveCell, selectedColumnConfigs]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
  });

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const fetchApplications = async (
    pageParam = page,
    pageSizeParam = pageSize
  ) => {
    const sort = sorting[0] ?? { id: "application_date", desc: true };

    // Trim filters before sending to API
    const cleanedFilters = Object.fromEntries(
      Object.entries(filters).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])
    );

    setLoading(true);
    try {
      const res = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filter: cleanedFilters,
          page: pageParam,
          pageSize: pageSizeParam,
          sortBy: sort.id,
          sortOrder: sort.desc ? "desc" : "asc",
          columns: selectedExtras,
        }),
      });

      if (!res.ok) {
        const t = await res.text().catch(() => "");
        throw new Error(`Failed to fetch applications: ${res.status} ${t}`);
      }

      const json = await res.json();
      setData(json.applications ?? []);
      setTotal(json.totalCount ?? 0);
    } catch (e) {
      console.error(e);
      setData([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  };

  // Initial load (newest on top)
  useEffect(() => {
    fetchApplications(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-fetch when columns change
  useEffect(() => {
    setPage(1);
    fetchApplications(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedExtras]);

  // Re-fetch when sorting changes
  useEffect(() => {
    setPage(1);
    fetchApplications(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sorting]);

  const handleSearch = () => {
    setPage(1);
    fetchApplications(1);
  };

  const handleReset = () => {
    setFilters(initialFilters);
    setSelectedExtras([]);
    setPage(1);
    setPageSize(50);
    // Reset to newest application_date on top
    setSorting([{ id: "application_date", desc: true }]);
    fetchApplications(1, 50);
  };

  const changePage = (newPage: number) => {
    setPage(newPage);
    fetchApplications(newPage);
  };

  const handlePageSizeChange = (value: string) => {
    const size = parseInt(value, 10);
    setPageSize(size);
    setPage(1);
    fetchApplications(1, size);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-end">
        <Input
          placeholder="Application No"
          value={filters.application_number}
          onChange={(e) =>
            setFilters({ ...filters, application_number: e.target.value })
          }
          className="w-40"
        />
        <Input
          placeholder="Full Name"
          value={filters.full_name}
          onChange={(e) =>
            setFilters({ ...filters, full_name: e.target.value })
          }
          className="w-40"
        />
        <Input
          placeholder="ID Card"
          value={filters.identity_card}
          onChange={(e) =>
            setFilters({ ...filters, identity_card: e.target.value })
          }
          className="w-40"
        />
        <Input
          placeholder="Property No"
          value={filters.property_number}
          onChange={(e) =>
            setFilters({ ...filters, property_number: e.target.value })
          }
          className="w-40"
        />
        <Input
          placeholder="Block"
          value={filters.block}
          onChange={(e) => setFilters({ ...filters, block: e.target.value })}
          className="w-32"
        />

        <Input
          placeholder="Society"
          value={filters.society}
          onChange={(e) => setFilters({ ...filters, society: e.target.value })}
          className="w-32"
        />

        <Button onClick={handleSearch}>Search</Button>
        <Button variant="outline" onClick={handleReset}>
          Reset
        </Button>
      </div>

      <div className="flex flex-wrap gap-4">
        {optionalColumns.map((col) => (
          <label key={col.key} className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={selectedExtras.includes(col.key)}
              onCheckedChange={(checked) => {
                setSelectedExtras((prev) =>
                  checked ? [...prev, col.key] : prev.filter((k) => k !== col.key)
                );
              }}
            />
            {col.label}
          </label>
        ))}
      </div>

      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead key={header.id}>
                  {flexRender(
                    header.column.columnDef.header,
                    header.getContext()
                  )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableRow>
              <TableCell
                colSpan={selectedColumnConfigs.length}
                className="text-center"
              >
                Loading...
              </TableCell>
            </TableRow>
          ) : table.getRowModel().rows.length ? (
            table.getRowModel().rows.map((row) => (
              <TableRow key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell
                colSpan={selectedColumnConfigs.length}
                className="text-center"
              >
                No results
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="text-sm text-muted-foreground">
          Page {page} of {totalPages} (Total {total})
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-sm">Results per page</span>
            <Select
              value={String(pageSize)}
              onValueChange={handlePageSizeChange}
            >
              <SelectTrigger className="w-20">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="50">50</SelectItem>
                <SelectItem value="100">100</SelectItem>
                <SelectItem value="200">200</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Pagination>
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  onClick={() => changePage(Math.max(1, page - 1))}
                />
              </PaginationItem>
              <PaginationItem>
                <PaginationLink isActive>{page}</PaginationLink>
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  onClick={() => changePage(Math.min(totalPages, page + 1))}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      </div>
    </div>
  );
}
