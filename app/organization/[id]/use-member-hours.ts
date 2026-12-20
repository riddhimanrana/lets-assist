"use client";

import { useCallback, useEffect, useState } from "react";

import { getOrganizationMembers } from "./admin/server/members";
import type { MemberEventDetail } from "./member-details-export";
import {
  getMemberEventDetails,
  getMemberVolunteerHours,
} from "./member-hours-actions";
import {
  memberHoursWindow,
  type MemberDirectoryMap,
  type MemberHoursMap,
  type MemberHoursPeriod,
} from "./members-shared";

type Details = { events: MemberEventDetail[]; totalHours: number };
export type DemoDetails = Record<string, Details>;

// A result only belongs to the exact organization, member and period that
// requested it. Clear it on the render that changes the query, before effects run.
function useRosterRead<T>(enabled: boolean, load: () => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    request: typeof load;
    attempt: number;
    data: T | null;
  } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void load().then(
      (data) => {
        if (!cancelled) setResult({ request: load, attempt, data });
      },
      () => {
        if (!cancelled) setResult({ request: load, attempt, data: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, load, attempt]);

  const current =
    enabled && result?.request === load && result.attempt === attempt
      ? result
      : null;
  return {
    data: current?.data,
    loading: enabled && !current,
    failed: current?.data === null,
    retry: () => setAttempt((count) => count + 1),
  };
}

function demoEvents(
  details: Details | undefined,
  dateRange: MemberHoursPeriod,
): Details {
  const period = memberHoursWindow(dateRange);
  const events = (details?.events ?? []).filter((event) => {
    if (!period) return true;
    const date = new Date(event.eventDate);
    return date >= period.from && date < period.to;
  });
  return {
    events,
    totalHours: events.reduce((sum, event) => sum + event.hours, 0),
  };
}

export function useMemberHours({
  organizationId,
  enabled,
  dateRange,
  demoMemberHours,
  demoMemberDetails,
}: {
  organizationId: string;
  enabled: boolean;
  dateRange: MemberHoursPeriod;
  demoMemberHours?: MemberHoursMap;
  demoMemberDetails?: DemoDetails;
}) {
  const load = useCallback(async (): Promise<MemberHoursMap> => {
    if (demoMemberHours) {
      if (!demoMemberDetails || !dateRange?.from) return demoMemberHours;
      return Object.fromEntries(
        Object.keys(demoMemberHours).map((id) => {
          const { events, totalHours } = demoEvents(
            demoMemberDetails[id],
            dateRange,
          );
          return [id, { totalHours, eventCount: events.length }];
        }),
      );
    }
    const result = await getMemberVolunteerHours(
      organizationId,
      memberHoursWindow(dateRange),
    );
    if (result.error) throw new Error(result.error);
    return result.memberHours;
  }, [organizationId, dateRange, demoMemberHours, demoMemberDetails]);
  return useRosterRead(enabled, load);
}

export function useMemberDirectory(organizationId: string, enabled: boolean) {
  const load = useCallback(async () => {
    const rows = await getOrganizationMembers(organizationId);
    const directory: MemberDirectoryMap = {};
    for (const row of rows) {
      directory[row.id] = {
        email: row.email ?? null,
        status: row.status ?? null,
        lastActivityAt: row.lastActivityAt ?? null,
      };
    }
    return directory;
  }, [organizationId]);
  return useRosterRead(enabled, load);
}

export function useMemberDetails(
  organizationId: string,
  userId: string | undefined,
  dateRange: MemberHoursPeriod,
  demoMemberDetails?: DemoDetails,
) {
  const load = useCallback(async (): Promise<Details> => {
    if (!userId) throw new Error("Member required.");
    if (demoMemberDetails)
      return demoEvents(demoMemberDetails[userId], dateRange);
    const result = await getMemberEventDetails(
      organizationId,
      userId,
      memberHoursWindow(dateRange),
    );
    if (result.error) throw new Error(result.error);
    return result;
  }, [organizationId, userId, dateRange, demoMemberDetails]);
  return useRosterRead(!!userId, load);
}
