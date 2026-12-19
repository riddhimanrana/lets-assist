"use client";

import { useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  XAxis,
  YAxis,
} from "recharts";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";

import type { ActivityReport } from "./actions";

/** Hours month by month, next to the registered and anonymous volunteer mix. */
export function ReportsCharts({
  reportData,
  loading,
}: {
  reportData: ActivityReport | null;
  loading: boolean;
}) {
  const chartConfig = useMemo(
    () =>
      ({
        total: {
          label: "Hours",
          color: "var(--primary)",
        },
        verified: {
          label: "Verified",
          color: "var(--chart-1)",
        },
        pending: {
          label: "Pending",
          color: "var(--chart-4)",
        },
        volunteers: {
          label: "Volunteers",
          color: "var(--chart-2)",
        },
      }) satisfies ChartConfig,
    [],
  );

  const monthlyData = reportData?.monthlyHours || [];
  const registeredVolunteerCount =
    reportData?.metrics?.registeredVolunteers ?? 0;
  const anonymousVolunteerCount = reportData?.metrics?.anonymousVolunteers ?? 0;
  const volunteerMixData = [
    {
      type: "Registered",
      volunteers: registeredVolunteerCount,
      fill: "var(--color-volunteers)",
    },
    {
      type: "Guests",
      volunteers: anonymousVolunteerCount,
      fill: "var(--color-pending)",
    },
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>
            <h3>Monthly hours</h3>
          </CardTitle>
          <CardDescription>
            Verified and pending hours month by month for the selected range
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="h-60 w-full" />
          ) : (
            <ChartContainer config={chartConfig} className="h-60 w-full">
              <AreaChart
                accessibilityLayer
                data={monthlyData}
                margin={{ left: 8, right: 12, top: 10, bottom: 0 }}
              >
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="month"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={10}
                  tick={{ fontSize: 12 }}
                />
                <YAxis width={36} tickLine={false} axisLine={false} unit="h" />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area
                  dataKey="verified"
                  type="linear"
                  fill="var(--color-verified)"
                  fillOpacity={0.25}
                  stroke="var(--color-verified)"
                  stackId="a"
                />
                <Area
                  dataKey="pending"
                  type="linear"
                  fill="var(--color-pending)"
                  fillOpacity={0.2}
                  stroke="var(--color-pending)"
                  stackId="a"
                />
              </AreaChart>
            </ChartContainer>
          )}
          <details
            className="mt-3"
            hidden={loading || monthlyData.length === 0}
          >
            <summary className="cursor-pointer rounded-md py-1 text-sm font-medium underline underline-offset-4 focus-visible:ring-2">
              View monthly totals
            </summary>
            <div
              className="max-h-72 overflow-auto"
              role="region"
              aria-label="Monthly breakdown"
              tabIndex={0}
            >
              <table className="w-full text-right text-xs tabular-nums">
                <caption className="sr-only">Monthly volunteer hours</caption>
                <thead className="sticky top-0 bg-card">
                  <tr>
                    <th scope="col" className="text-left py-2">
                      Month
                    </th>
                    <th scope="col">Verified</th>
                    <th scope="col">Pending</th>
                    <th scope="col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyData.map((row) => (
                    <tr key={row.sortKey} className="border-t">
                      <th scope="row" className="py-2 text-left font-medium">
                        {row.month}
                      </th>
                      <td>{row.verified.toFixed(1)}</td>
                      <td>{row.pending.toFixed(1)}</td>
                      <td>{row.total.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>Volunteer mix</h3>
          </CardTitle>
          <CardDescription>
            {loading
              ? "Registered and guest volunteers"
              : `${registeredVolunteerCount} registered · ${anonymousVolunteerCount} guests`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="h-60 w-full" />
          ) : (
            <ChartContainer config={chartConfig} className="h-60 w-full">
              <RechartsBarChart
                accessibilityLayer
                data={volunteerMixData}
                layout="vertical"
                margin={{ left: 0, right: 12, top: 10, bottom: 0 }}
              >
                <CartesianGrid horizontal={false} />
                <XAxis type="number" hide />
                <YAxis
                  dataKey="type"
                  type="category"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12 }}
                  width={80}
                />
                <ChartTooltip
                  content={<ChartTooltipContent nameKey="type" />}
                />
                <Bar dataKey="volunteers" radius={[0, 5, 5, 0]} />
              </RechartsBarChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
