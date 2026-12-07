"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fetchApplications } from "@/actions/pull-actions";

/** Fetch chosen application numbers or whole months, as md.py's --app-no and --month did. */
export default function FetchApplicationsForm() {
  const [numbers, setNumbers] = useState("");
  const [months, setMonths] = useState("");
  const [pending, startTransition] = useTransition();

  const submit = (input: { numbers?: string; months?: string }, clear: () => void) =>
    startTransition(async () => {
      const result = await fetchApplications(input);
      if (result.ok) {
        toast.success(result.message);
        clear();
      } else {
        toast.error(result.message);
      }
    });

  return (
    <div className="grid gap-4 rounded-lg border p-4 md:grid-cols-2">
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit({ numbers }, () => setNumbers(""));
        }}
      >
        <Label htmlFor="fetch-numbers">Fetch specific applications</Label>
        <div className="flex gap-2">
          <Input
            id="fetch-numbers"
            value={numbers}
            onChange={(event) => setNumbers(event.target.value)}
            placeholder="260103588, 260103589"
            inputMode="numeric"
          />
          <Button type="submit" variant="outline" disabled={pending || !numbers.trim()}>
            Fetch
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Application numbers separated by commas or spaces.</p>
      </form>

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit({ months }, () => setMonths(""));
        }}
      >
        <Label htmlFor="fetch-months">Fetch whole months</Label>
        <div className="flex gap-2">
          <Input
            id="fetch-months"
            value={months}
            onChange={(event) => setMonths(event.target.value)}
            placeholder="2508-2610 or aug25"
          />
          <Button type="submit" variant="outline" disabled={pending || !months.trim()}>
            Fetch
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Year and month as YYMM, a name such as aug25, or a range. Only missing applications are requested.
        </p>
      </form>
    </div>
  );
}
