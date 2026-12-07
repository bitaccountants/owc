"use client";

import { Bar, BarChart, CartesianGrid, LabelList, XAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { MonthCount } from "@/lib/pulls";

const config = {
  count: { label: "Applications", color: "var(--primary)" },
} satisfies ChartConfig;

function monthLabel(month: string) {
  const [year, m] = month.split("-").map(Number);
  const name = new Date(Date.UTC(year, m - 1, 1)).toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  return m === 1 ? `${name} ${String(year).slice(2)}` : name;
}

export default function MonthChart({ data }: { data: MonthCount[] }) {
  return (
    <ChartContainer config={config} className="aspect-auto h-64 w-full">
      <BarChart data={data} margin={{ top: 20, left: 4, right: 4 }} accessibilityLayer>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={monthLabel} />
        <ChartTooltip
          cursor={false}
          content={<ChartTooltipContent labelFormatter={(_, payload) => payload?.[0]?.payload?.month} />}
        />
        <Bar dataKey="count" fill="var(--color-count)" radius={[4, 4, 0, 0]}>
          <LabelList
            dataKey="count"
            position="top"
            className="fill-muted-foreground"
            fontSize={11}
            formatter={(value: number) => value.toLocaleString("en-GB")}
          />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
