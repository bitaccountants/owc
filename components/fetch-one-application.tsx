"use client";

import { useTransition } from "react";
import { RotateCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fetchApplications } from "@/actions/pull-actions";

/** Requests one application from LDA; with `refresh` the stored record is replaced by the current answer. */
export default function FetchOneApplication({
  applicationNumber,
  label,
  refresh = false,
}: {
  applicationNumber: number;
  label: string;
  refresh?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await fetchApplications({ numbers: String(applicationNumber), refresh });
          if (result.ok) toast.success(`${result.message} Check the Runs page for the result.`);
          else toast.error(result.message);
        })
      }
    >
      <RotateCw className={pending ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
      {label}
    </Button>
  );
}
