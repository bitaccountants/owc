"use client";

import ApplicationsTable from "@/components/applications-table";

export default function ApplicationsPage() {
  return (
    <div className="flex flex-col gap-5 w-full">
      <h1 className="text-2xl font-semibold tracking-tight">Applications</h1>
      <ApplicationsTable />
    </div>
  );
}
