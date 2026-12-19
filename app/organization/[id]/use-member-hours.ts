"use client";

import { useEffect, useMemo, useState } from "react";

import { getOrganizationMembers } from "./admin/actions";
import { getMemberVolunteerHours } from "./member-hours-actions";
import {
  memberHoursQueryPeriod,
  type MemberDirectoryMap,
  type MemberHoursMap,
  type MemberHoursPeriod,
} from "./members-shared";

type Read<T> = () => Promise<T>;

/** A result only belongs to the exact organization, permission and dates
 * that requested it. Never let a previous period become a new export. */
export function useMemberRead<T>(read: Read<T> | null) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    read: Read<T>;
    attempt: number;
    data?: T;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!read) return;
    let cancelled = false;
    void read().then(
      (data) => {
        if (!cancelled) setResult({ read, attempt, data, failed: false });
      },
      () => {
        if (!cancelled) setResult({ read, attempt, failed: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [read, attempt]);

  const current =
    result?.read === read && result?.attempt === attempt ? result : null;
  return {
    data: current?.data,
    loading: !!read && !current,
    failed: current?.failed ?? false,
    retry: () => setAttempt((count) => count + 1),
  };
}

const NO_HOURS: MemberHoursMap = {};
const NO_DIRECTORY: MemberDirectoryMap = {};

export function useMemberHours({
  organizationId,
  enabled,
  dateRange,
  demoMemberHours,
}: {
  organizationId: string;
  enabled: boolean;
  dateRange: MemberHoursPeriod;
  demoMemberHours?: MemberHoursMap;
}) {
  const read = useMemo(() => {
    if (!enabled || !organizationId || demoMemberHours) return null;
    return async () => {
      const result = await getMemberVolunteerHours(
        organizationId,
        memberHoursQueryPeriod(dateRange),
      );
      if (result.error) throw new Error("Hours unavailable.");
      return result.memberHours;
    };
  }, [enabled, organizationId, demoMemberHours, dateRange]);
  const { data, loading, failed, retry } = useMemberRead(read);

  return {
    memberHours: demoMemberHours ?? data ?? NO_HOURS,
    loadingHours: loading,
    hoursFailed: failed,
    retryHours: retry,
  };
}

export function useMemberDirectory({
  organizationId,
  enabled,
}: {
  organizationId: string;
  enabled: boolean;
}) {
  const read = useMemo(() => {
    if (!enabled || !organizationId) return null;
    return async () => {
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
    };
  }, [enabled, organizationId]);
  const { data, loading, failed, retry } = useMemberRead(read);

  return {
    directory: data ?? NO_DIRECTORY,
    loadingDirectory: loading,
    directoryFailed: failed,
    retryDirectory: retry,
  };
}
