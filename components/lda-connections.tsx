"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { setConnections } from "@/actions/pull-actions";

/** Lets the admin choose how many requests may be open to LDA at once. */
export default function LdaConnections({ value, max }: { value: number; max: number }) {
  const [current, setCurrent] = useState(value);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-4 py-3 text-sm">
      <Label htmlFor="lda-connections">Connections to LDA at once</Label>
      <select
        id="lda-connections"
        value={current}
        disabled={pending}
        onChange={(event) => {
          const next = Number(event.target.value);
          const previous = current;
          setCurrent(next);
          startTransition(async () => {
            const result = await setConnections(next);
            if (result.ok) toast.success(result.message);
            else {
              setCurrent(previous);
              toast.error(result.message);
            }
          });
        }}
        className="h-9 rounded-md border bg-background px-2"
      >
        {Array.from({ length: max }, (_, index) => index + 1).map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <span className="text-xs text-muted-foreground">
        Shared by all running application jobs. Running jobs pick up a change within about a minute, and drop to one
        connection for ten minutes whenever LDA says it is receiving too many requests.
      </span>
    </div>
  );
}
