import "server-only";

import { safeConsole } from "@/lib/safe-console";
import { safeErrorAttributes } from "@/lib/log-privacy";

export type StatisticsReadResult<T> =
  { data: T; error?: never } | { data?: never; error: string };

export function statisticsReadFailure(
  scope: "reports" | "moderation",
  error: unknown,
) {
  // The existing privacy sink retains reviewed codes, never backend context,
  // provider text or rows. Static event names distinguish the two readers.
  safeConsole.error(
    scope === "reports"
      ? "Report statistics read failed"
      : "Moderation statistics read failed",
    safeErrorAttributes(error),
  );
  return {
    error:
      scope === "reports"
        ? "Unable to load report statistics. Please try again."
        : "Unable to load moderation statistics. Please try again.",
  };
}
