import { ChartColumn } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { formatHoursDuration } from "@/lib/format/hours";

interface ActivityChartProps {
  data: { month: string; hours: number }[];
}

// The dashboard only needs six fixed bars. Expose their values directly so
// the chart works on touch, with a screen reader and before hydration.
export function ActivityChart({ data }: ActivityChartProps) {
  const values = data.map(({ month, hours }) => ({
    month,
    hours: Number.isFinite(hours) && hours > 0 ? hours : 0,
  }));
  const peak = Math.max(0, ...values.map((row) => row.hours));
  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>Activity chart</CardTitle>
        <CardDescription>
          Verified hours by month of service over the past 6 months.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {peak > 0 ? (
          <ul
            aria-label="Monthly verified hours"
            className="flex h-64 gap-1 sm:gap-3"
          >
            {values.map(({ month, hours }) => (
              <li
                key={month}
                className="flex min-w-0 flex-1 flex-col items-center gap-2 text-xs tabular-nums"
              >
                <div className="relative flex w-full flex-1 items-end justify-center border-b">
                  <div
                    aria-hidden="true"
                    className="w-4/5 max-w-16 rounded-t-md bg-primary"
                    style={{ height: `${(hours / peak) * 100}%` }}
                  />
                </div>
                <span className="text-muted-foreground">{month}</span>
                <span className="min-h-8 max-w-full text-center font-medium wrap-anywhere">
                  {formatHoursDuration(hours)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty className="p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ChartColumn aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No verified hours in this period</EmptyTitle>
              <EmptyDescription>
                Your records stay available in All hours, including older
                service and self-reported hours.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </CardContent>
    </Card>
  );
}
