"use client";

import { useTransition } from "react";
import { Play, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { retryErrors, runNow, updatePending } from "@/actions/pull-actions";

type ButtonProps = React.ComponentProps<typeof Button>;

function useAction(action: () => Promise<{ ok: boolean; message: string }>) {
  const [pending, startTransition] = useTransition();
  const run = () =>
    startTransition(async () => {
      const result = await action();
      if (result.ok) toast.success(result.message);
      else toast.error(result.message);
    });
  return { pending, run };
}

export function RunNowButton({ worker, children = "Run now", ...props }: { worker?: string } & ButtonProps) {
  const { pending, run } = useAction(() => runNow(worker));
  return (
    <Button onClick={run} disabled={pending} {...props}>
      <Play className="h-4 w-4" />
      {pending ? "Starting" : children}
    </Button>
  );
}

export function RetryButton({
  ids,
  children = "Retry",
  ...props
}: { ids?: number[] } & ButtonProps) {
  const { pending, run } = useAction(() => retryErrors(ids));
  return (
    <Button variant="outline" size="sm" onClick={run} disabled={pending} {...props}>
      <RotateCw className={pending ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
      {children}
    </Button>
  );
}

/** Starts the update of unfinished applications, which otherwise runs every Monday. */
export function UpdatePendingButton(props: ButtonProps) {
  const { pending, run } = useAction(() => updatePending());
  return (
    <Button variant="outline" onClick={run} disabled={pending} {...props}>
      <RotateCw className={pending ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
      {pending ? "Starting" : "Update pending"}
    </Button>
  );
}
