"use client";

import { useState } from "react";
import { ExternalLink, Eye, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ApplicationDocument } from "@/lib/application-view";

const size = (bytes?: number) =>
  bytes === undefined
    ? ""
    : bytes >= 1024 ** 2
      ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Documents of one application or property, with an inline preview for archived PDFs. */
export default function ApplicationDocuments({
  documents,
  emptyText = "No documents are linked to this application yet.",
}: {
  documents: ApplicationDocument[];
  emptyText?: string;
}) {
  const firstPreview = documents.find((document) => document.previewable);
  const [selected, setSelected] = useState<string | null>(firstPreview?.key ?? null);
  const current = documents.find((document) => document.key === selected);

  if (documents.length === 0) {
    return (
      <p className="rounded-lg border px-4 py-8 text-center text-sm text-muted-foreground">
        {emptyText}
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-4">
      <ul className="flex min-w-0 flex-[2_1_380px] flex-col gap-2">
        {documents.map((document) => (
          <li
            key={document.key}
            className={cn(
              "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5",
              document.key === selected && "border-primary",
            )}
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <div className="font-mono text-xs break-all">{document.name}</div>
                <div className="text-xs text-muted-foreground">
                  {[
                    document.source === "archive" ? "In our archive" : "On LDA's website",
                    document.relation,
                    size(document.bytes),
                    document.sourceDate,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {document.previewable && (
                <Button variant="outline" size="sm" onClick={() => setSelected(document.key)}>
                  <Eye className="h-4 w-4" />
                  Preview
                </Button>
              )}
              {document.href && (
                <Button variant="ghost" size="sm" asChild>
                  <a href={document.href} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="h-4 w-4" />
                    Open
                  </a>
                </Button>
              )}
              {document.downloadHref && (
                <Button variant="ghost" size="sm" asChild>
                  <a href={document.downloadHref}>Download</a>
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>

      <div className="min-w-0 flex-[3_1_480px] overflow-hidden rounded-lg border bg-sidebar">
        {current?.href && current.previewable ? (
          <iframe key={current.key} src={current.href} title={`Preview of ${current.name}`} className="h-[75vh] w-full" />
        ) : (
          <p className="px-4 py-16 text-center text-sm text-muted-foreground">
            Choose Preview on an archived PDF to read it here.
          </p>
        )}
      </div>
    </div>
  );
}
