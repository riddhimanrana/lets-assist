import { useMemo, useEffect, useState, type RefObject } from "react";
import type { Project } from "@/types";
import { getAttendanceSession } from "@/lib/attendance/schedule";
import { getSessionProgress } from "./attendance-session";

/**
 * Resolves the session a QR code points at and tracks how far through it the
 * volunteer is, measured from their check-in time to the session end.
 */
export function useSessionProgress({
  project,
  scheduleId,
  checkInTime,
  sessionHasEnded,
  setSessionHasEnded,
  elapsedTimeRef,
}: {
  project: Project;
  scheduleId: string;
  checkInTime: Date | null;
  sessionHasEnded: boolean;
  setSessionHasEnded: (ended: boolean) => void;
  elapsedTimeRef: RefObject<number>;
}) {
  const sessionDetails = useMemo(
    () => getAttendanceSession(project, scheduleId),
    [project, scheduleId],
  );
  const endsAt = sessionDetails?.endsAt;
  const [progressPercentage, setProgressPercentage] = useState(0);
  const [remainingTimeFormatted, setRemainingTimeFormatted] = useState("");

  useEffect(() => {
    if (sessionHasEnded) return;
    if (!checkInTime || endsAt === undefined) {
      setProgressPercentage(0);
      setRemainingTimeFormatted("");
      return;
    }

    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      const now = Date.now();
      const progress = getSessionProgress(checkInTime.getTime(), endsAt, now);
      elapsedTimeRef.current = progress.elapsedMs;
      setProgressPercentage(progress.progressPercentage);
      setRemainingTimeFormatted(progress.remainingTimeFormatted);
      if (progress.ended) setSessionHasEnded(true);
      else timer = setTimeout(update, Math.min(1000, endsAt - now));
    };
    update();
    return () => clearTimeout(timer);
  }, [
    checkInTime,
    endsAt,
    elapsedTimeRef,
    sessionHasEnded,
    setSessionHasEnded,
  ]);

  return { sessionDetails, progressPercentage, remainingTimeFormatted };
}
