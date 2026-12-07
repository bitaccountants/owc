"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { getAdmin } from "@/lib/admin";
import { WORKERS, WORKER_LABEL } from "@/lib/pulls";
import { LDA_CONNECTIONS_MAX, setLdaConnections } from "@/lib/settings";

type ActionResult = { ok: boolean; message: string };

/**
 * Starts the pull workflow on GitHub for a queued run.
 * Returns false when no runner is configured, so the run stays queued.
 */
type FetchOptions = { app_numbers?: string; months?: string; max_requests?: string; refresh?: string };

async function dispatch(runId: number, worker: string, mode: "pull" | "retry" | "update", options: FetchOptions = {}) {
  const repo = process.env.GITHUB_PULL_REPO;
  const token = process.env.GITHUB_PULL_TOKEN;
  if (!repo || !token) return false;

  // Each worker has its own workflow, and GitHub rejects inputs a workflow does not declare.
  const target =
    worker === "attachments"
      ? {
          workflow: process.env.GITHUB_ATTACHMENTS_WORKFLOW ?? "attachments-backfill.yml",
          inputs: { run_id: String(runId) },
        }
      : {
          workflow: process.env.GITHUB_PULL_WORKFLOW ?? "applications-pull.yml",
          inputs: { run_id: String(runId), worker, mode, ...options },
        };
  const response = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/${target.workflow}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ ref: process.env.GITHUB_PULL_REF ?? "main", inputs: target.inputs }),
    },
  );
  if (!response.ok) {
    throw new Error(`GitHub refused to start the workflow (HTTP ${response.status}).`);
  }
  return true;
}

async function queueRun(
  worker: string,
  trigger: "manual" | "retry",
  options: FetchOptions = {},
  note?: string,
  mode?: "update",
): Promise<string> {
  const run = await prisma.pullRun.create({
    data: { worker, trigger, status: "queued", log: note ? `Requested: ${note}
` : undefined },
  });
  try {
    const started = await dispatch(run.id, worker, mode ?? (trigger === "retry" ? "retry" : "pull"), options);
    return started
      ? `${WORKER_LABEL[worker]} run #${run.id} started.`
      : `${WORKER_LABEL[worker]} run #${run.id} queued. No runner is connected yet, so it will wait.`;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The runner could not be started.";
    await prisma.pullRun.update({
      where: { id: run.id },
      data: { status: "failed", message, finished_at: new Date() },
    });
    throw error;
  }
}

function refresh() {
  for (const path of ["/", "/runs", "/errors"]) revalidatePath(path);
}

function failure(error: unknown): ActionResult {
  const code = (error as { code?: string }).code;
  if (code === "P2021" || code === "P2022") {
    return { ok: false, message: "The pull tables are missing. Apply the database migration first." };
  }
  return { ok: false, message: error instanceof Error ? error.message : "Something went wrong." };
}

export async function runNow(worker?: string): Promise<ActionResult> {
  if (!(await getAdmin())) return { ok: false, message: "You are not allowed to start pulls." };
  const targets = worker ? WORKERS.filter((w) => w === worker) : [...WORKERS];
  if (targets.length === 0) return { ok: false, message: "Unknown worker." };
  try {
    const messages: string[] = [];
    for (const target of targets) messages.push(await queueRun(target, "manual"));
    refresh();
    return { ok: true, message: messages.join(" ") };
  } catch (error) {
    refresh();
    return failure(error);
  }
}

/** Queues open errors for another attempt. With no ids, queues every open error. */
export async function retryErrors(ids?: number[]): Promise<ActionResult> {
  if (!(await getAdmin())) return { ok: false, message: "You are not allowed to retry pulls." };
  try {
    const where = { status: "open", ...(ids ? { id: { in: ids } } : {}) };
    const open = await prisma.pullError.findMany({ where, select: { id: true, worker: true } });
    if (open.length === 0) return { ok: true, message: "Nothing to retry." };

    await prisma.pullError.updateMany({
      where: { id: { in: open.map((e) => e.id) } },
      data: { status: "queued" },
    });
    const messages: string[] = [];
    for (const worker of new Set(open.map((e) => e.worker))) {
      messages.push(await queueRun(worker, "retry"));
    }
    refresh();
    return { ok: true, message: `${open.length} queued for retry. ${messages.join(" ")}` };
  } catch (error) {
    refresh();
    return failure(error);
  }
}

const MONTH_PART = /^([a-z]{3}[0-9]{2}|[0-9]{4})(-([a-z]{3}[0-9]{2}|[0-9]{4}))?$/;

/**
 * Fetches specific application numbers, or scans whole months, like md.py's
 * --app-no and --month. Numbers take priority when both are given.
 */
export async function fetchApplications(input: {
  numbers?: string;
  months?: string;
  /** Replace stored records with LDA's current answer instead of only adding missing ones. */
  refresh?: boolean;
}): Promise<ActionResult> {
  if (!(await getAdmin())) return { ok: false, message: "You are not allowed to start pulls." };

  const numbers = (input.numbers ?? "").split(/[^0-9]+/).filter(Boolean);
  const months = (input.months ?? "").toLowerCase().split(/[ ,;]+/).filter(Boolean);
  if (numbers.length === 0 && months.length === 0) {
    return { ok: false, message: "Enter application numbers or months to fetch." };
  }
  if (numbers.some((n) => n.length < 6 || n.length > 10)) {
    return { ok: false, message: "Application numbers are 9 digits, for example 260103588." };
  }
  if (numbers.length > 2000) return { ok: false, message: "Fetch at most 2,000 numbers at a time." };
  if (numbers.length === 0 && months.some((m) => !MONTH_PART.test(m))) {
    return { ok: false, message: "Write months as 2508, aug25, or a range such as 2508-2610." };
  }

  try {
    const message = numbers.length
      ? await queueRun(
          "applications",
          "manual",
          { app_numbers: numbers.join(","), ...(input.refresh ? { refresh: "true" } : {}) },
          `${numbers.length} application numbers${input.refresh ? ", refreshing stored records" : ""}`,
        )
      : await queueRun(
          "applications",
          "manual",
          { months: months.join(","), max_requests: "400000" },
          `months ${months.join(", ")}`,
        );
    refresh();
    return { ok: true, message };
  } catch (error) {
    refresh();
    return failure(error);
  }
}

/**
 * Compares unfinished applications with LDA and records the ones that have been decided.
 * The same job runs by itself every Monday.
 */
export async function updatePending(): Promise<ActionResult> {
  if (!(await getAdmin())) return { ok: false, message: "You are not allowed to start pulls." };
  try {
    const message = await queueRun("applications", "manual", {}, "update of unfinished applications", "update");
    refresh();
    return { ok: true, message };
  } catch (error) {
    refresh();
    return failure(error);
  }
}

/** Sets how many requests may be open to LDA at once, across all running application jobs. */
export async function setConnections(value: number): Promise<ActionResult> {
  if (!(await getAdmin())) return { ok: false, message: "You are not allowed to change this." };
  if (!Number.isInteger(value) || value < 1 || value > LDA_CONNECTIONS_MAX) {
    return { ok: false, message: `Choose a number from 1 to ${LDA_CONNECTIONS_MAX}.` };
  }
  try {
    const saved = await setLdaConnections(value);
    refresh();
    return { ok: true, message: `Up to ${saved} connection${saved === 1 ? "" : "s"} to LDA at once.` };
  } catch (error) {
    return failure(error);
  }
}
