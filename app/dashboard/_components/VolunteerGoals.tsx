"use client";
import { safeConsole } from "@/lib/safe-console";

import { customPeriod, goalPeriods, periodProgress } from "./goal-progress";
import type { DashboardCertificate } from "./dashboard-data";
import { useRouter } from "next/navigation";

import { useMemo, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatHoursDuration } from "@/lib/format/hours";
import { ProgressCircle } from "./ProgressCircle";
import { saveVolunteerGoal } from "../goal-actions";
import { toast } from "sonner";
import { Check, CheckCircle, Pencil, X } from "lucide-react";
import { DateRange } from "@daypicker/react";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { GoalSnapshot } from "./goal-snapshot";

interface GoalsProps {
  userId: string;
  totalHours: number;
  totalEvents: number;
  initialGoals: GoalSnapshot;
  certificates: readonly DashboardCertificate[];
}

export function VolunteerGoals({
  userId,
  totalHours,
  totalEvents,
  initialGoals,
  certificates,
}: GoalsProps) {
  const router = useRouter();
  const [stored, setStored] = useState(initialGoals);
  const goals = stored?.values ?? { hours_goal: 0, events_goal: 0 };
  const saveInProgress = useRef(false);
  const [saving, setSaving] = useState(false);

  const [editingHours, setEditingHours] = useState(false);
  const [editingEvents, setEditingEvents] = useState(false);
  const [tempHoursGoal, setTempHoursGoal] = useState("");
  const [tempEventsGoal, setTempEventsGoal] = useState("");

  // Date range state
  const [selectedPeriod, setSelectedPeriod] = useState<string>("lifetime");
  const [customDateRange, setCustomDateRange] = useState<
    DateRange | undefined
  >();
  const periods = useMemo(() => goalPeriods(new Date()), []);
  const range =
    selectedPeriod === "custom"
      ? customPeriod(customDateRange)
      : periods[selectedPeriod as keyof typeof periods];
  const { hours: filteredHours, events: filteredEvents } = useMemo(
    () =>
      range
        ? periodProgress(certificates, range)
        : { hours: totalHours, events: totalEvents },
    [certificates, range, totalHours, totalEvents],
  );

  // Calculate percentages using filtered data
  const hoursPercentage =
    goals.hours_goal > 0
      ? Math.min(100, (filteredHours / goals.hours_goal) * 100)
      : 0;
  const eventsPercentage =
    goals.events_goal > 0
      ? Math.min(100, (filteredEvents / goals.events_goal) * 100)
      : 0;

  const handlePeriodChange = (period: string | null) => {
    if (!period) return;
    setSelectedPeriod(period);
    if (period !== "custom") setCustomDateRange(undefined);
  };

  async function saveGoal(type: "hours" | "events" | "repair") {
    if (saveInProgress.current) return;
    const text = type === "hours" ? tempHoursGoal : tempEventsGoal;
    const value = Number(text);
    if (
      type !== "repair" &&
      (!text.trim() || !Number.isSafeInteger(value) || value < 0)
    ) {
      toast.error("Use a non-negative whole number.");
      return;
    }
    saveInProgress.current = true;
    setSaving(true);
    try {
      const result = await saveVolunteerGoal({
        userId,
        revision: stored?.revision ?? null,
        change: type === "repair" ? { type } : { type, value },
      });
      if (result.status === "conflict") {
        toast.error(
          "Your goals changed elsewhere. Reloading the latest values.",
        );
        router.refresh();
        return;
      }
      if (result.status !== "saved") {
        toast.error(
          result.status === "unauthorized"
            ? "Please sign in again to edit goals."
            : "Could not confirm the update. Please retry.",
        );
        return;
      }
      setStored(result.snapshot);
      if (type !== "repair") cancelEditing(type);
      toast.success(
        type === "repair"
          ? "Goals repaired"
          : type === "hours"
            ? "Hours goal updated"
            : "Projects goal updated",
      );
    } catch (error) {
      safeConsole.error("Could not confirm the goal update", error);
      toast.error("Could not confirm the update. Please retry.");
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  }

  // Handle start editing
  const startEditing = (type: "hours" | "events") => {
    if (type === "hours") {
      setTempHoursGoal(goals.hours_goal.toString());
      setEditingHours(true);
    } else {
      setTempEventsGoal(goals.events_goal.toString());
      setEditingEvents(true);
    }
  };

  // Handle cancel editing
  const cancelEditing = (type: "hours" | "events") => {
    if (type === "hours") {
      setEditingHours(false);
    } else {
      setEditingEvents(false);
    }
  };

  if (stored?.values === null) {
    return (
      <Alert>
        <AlertTitle>Some saved goals need repair</AlertTitle>
        <AlertDescription>
          <p>
            Keep valid targets and reset missing or invalid targets to zero.
            Your recorded hours and projects stay the same.
          </p>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => saveGoal("repair")}
          >
            {saving ? "Repairing…" : "Repair goals"}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <p className="text-sm font-medium">Goal period</p>

        <Select value={selectedPeriod} onValueChange={handlePeriodChange}>
          <SelectTrigger className="w-full" aria-label="Goal period">
            <SelectValue placeholder="Select time period">
              {selectedPeriod === "custom"
                ? "Custom date range"
                : periods[selectedPeriod as keyof typeof periods]?.label ||
                  "Select time period"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {Object.entries(periods).map(([key, period]) => (
              <SelectItem key={key} value={key}>
                {period.label}
              </SelectItem>
            ))}
            <SelectItem value="custom">Custom date range</SelectItem>
          </SelectContent>
        </Select>

        {selectedPeriod === "custom" && (
          <DateRangePicker
            value={customDateRange}
            onChange={setCustomDateRange}
            placeholder="Select custom date range"
            showQuickSelect={true}
          />
        )}

        {selectedPeriod !== "lifetime" && (
          <p className="text-muted-foreground text-xs">
            {range
              ? "Verified hours and projects in this period"
              : "Select both dates. Showing lifetime progress."}
          </p>
        )}
      </div>

      <div className="divide-y border-t">
        <GoalRow
          saving={saving}
          title="Hours goal"
          summary={
            goals.hours_goal > 0
              ? // Use formatHoursDuration for both current and goal hours
                `${formatHoursDuration(Math.min(filteredHours, goals.hours_goal))} / ${formatHoursDuration(goals.hours_goal)} completed`
              : "Set a target for volunteer hours"
          }
          hasGoal={goals.hours_goal > 0}
          percentage={hoursPercentage}
          editing={editingHours}
          value={tempHoursGoal}
          onValueChange={setTempHoursGoal}
          onEdit={() => startEditing("hours")}
          onSave={() => saveGoal("hours")}
          onCancel={() => cancelEditing("hours")}
        />
        <GoalRow
          saving={saving}
          title="Projects goal"
          summary={
            goals.events_goal > 0
              ? `${Math.min(filteredEvents, goals.events_goal)}/${goals.events_goal} projects completed`
              : "Set a target for volunteer projects"
          }
          hasGoal={goals.events_goal > 0}
          percentage={eventsPercentage}
          editing={editingEvents}
          value={tempEventsGoal}
          onValueChange={setTempEventsGoal}
          onEdit={() => startEditing("events")}
          onSave={() => saveGoal("events")}
          onCancel={() => cancelEditing("events")}
        />
      </div>

      {(hoursPercentage >= 100 || eventsPercentage >= 100) && (
        <Alert variant="success">
          <CheckCircle aria-hidden="true" />
          <AlertTitle>Goal achieved!</AlertTitle>
          <AlertDescription>
            Congratulations on reaching your volunteering goal! Consider setting
            a new target to continue your impact.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/** One goal: its progress on the left edge, the ring on the right, edited in place. */
function GoalRow({
  saving,
  title,
  summary,
  hasGoal,
  percentage,
  editing,
  value,
  onValueChange,
  onEdit,
  onSave,
  onCancel,
}: {
  saving: boolean;
  title: string;
  summary: string;
  hasGoal: boolean;
  percentage: number;
  editing: boolean;
  value: string;
  onValueChange: (value: string) => void;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 last:pb-0">
      <div className="grid min-w-0 gap-1">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground text-sm">{summary}</p>

        {editing ? (
          <div className="flex items-center gap-1">
            <Input
              disabled={saving}
              type="number"
              min="0"
              aria-label={title}
              value={value}
              onChange={(e) => onValueChange(e.target.value)}
              className="mr-1 w-20"
              autoFocus
            />
            <Button
              variant="ghost"
              size="icon"
              disabled={saving}
              aria-label={`Save ${title.toLowerCase()}`}
              onClick={onSave}
            >
              <Check aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={saving}
              aria-label={`Cancel editing ${title.toLowerCase()}`}
              onClick={onCancel}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <Button
            disabled={saving}
            variant="ghost"
            className="-ml-2 w-fit"
            aria-label={`${hasGoal ? "Edit" : "Set"} ${title.toLowerCase()}`}
            onClick={onEdit}
          >
            <Pencil data-icon="inline-start" aria-hidden="true" />
            {hasGoal ? "Edit goal" : "Set goal"}
          </Button>
        )}
      </div>

      <ProgressCircle
        label={`${title} progress`}
        value={percentage}
        size={64}
        strokeWidth={5}
        showLabel={hasGoal}
        emptyLabel={hasGoal ? undefined : "Not set"}
      />
    </div>
  );
}
