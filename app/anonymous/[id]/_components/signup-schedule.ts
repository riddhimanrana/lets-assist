import { zonedFormatter } from "@/lib/format/zoned-formatter";
import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import type { Project } from "@/types";

// Only the current volunteer's display data crosses the receipt boundary.
export type ReceiptProject = Pick<
  Project,
  | "id"
  | "title"
  | "project_timezone"
  | "waiver_required"
  | "verification_method"
>;

// Slot data from the server
export interface SlotData {
  project_signup_id: string;
  status: string;
  schedule_id: string;
  scheduleLabel: string;
  check_in_time: string | null;
  check_out_time: string | null;
  waiverSignature?: { signed_at: string | null } | null;
  certificateId?: string;
  published: boolean;
  endsAt: number | null;
}

// The server resolves the project-local session once. A guest's device
// timezone cannot change whether a session has ended or been published.
export function guestSlotTiming(slot: SlotData, now: number) {
  const endsAt = slot.endsAt;
  const isProjectOver = endsAt != null && now >= endsAt;
  const checkedIn = slot.check_in_time ? Date.parse(slot.check_in_time) : NaN;
  const percent =
    endsAt != null && Number.isFinite(checkedIn) && endsAt > checkedIn
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round((100 * (now - checkedIn)) / (endsAt - checkedIn)),
          ),
        )
      : 0;
  return { isProjectOver, percent };
}

const moment = zonedFormatter("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
const dateOnly = zonedFormatter("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const timeOnly = zonedFormatter("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

/** Never use the browser's local date for a receipt rendered on the server. */
export function receiptDate(
  value: string | null,
  project: ReceiptProject,
  part: "moment" | "date" | "time" = "moment",
) {
  if (!value) return "";
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return "";
  const formatter =
    part === "moment" ? moment : part === "date" ? dateOnly : timeOnly;
  return formatter(project.project_timezone || DEFAULT_PROJECT_TIMEZONE).format(
    date,
  );
}
