import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAnonymousSignupAccessRecord } from "@/lib/anonymous-signup-access";
import { guestShiftDetails } from "@/lib/projects/guest-shift";
import {
  AnonymousSignupWaiverError,
  confirmAnonymousSignupWithCapacity,
  MAX_PENDING_SIGNUPS,
} from "@/lib/projects/signup-capacity";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Project } from "@/types";

type PendingReview = {
  state: "pending";
  title: string;
  projectId: string;
  slots: { id: string; scheduleId: string; label: string }[];
};
type Review =
  PendingReview | { state: "confirmed" } | { state: "error"; message: string };
type GuestProject = Pick<
  Project,
  "id" | "title" | "schedule" | "event_type" | "project_timezone"
>;

const invalid = {
  state: "error",
  message: "This link is missing, invalid or has been replaced.",
} as const;
const unavailable = {
  state: "error",
  message:
    "We couldn’t check your signup. Try opening this link again in a moment.",
} as const;
const uncertain = {
  state: "error",
  message:
    "We couldn’t verify the result. Reopen this link to check the status before trying again.",
} as const;
const changed = {
  state: "error",
  message:
    "Your shifts changed. Refresh this page to review the current selection.",
} as const;

/** Safe on a GET, including a mail scanner or a link preview. */
export async function readGuestReview(
  id: string,
  token: string,
): Promise<Review> {
  if (!z.guid().safeParse(id).success || !z.guid().safeParse(token).success)
    return invalid;
  try {
    const { data: guest, error } = await getAnonymousSignupAccessRecord<{
      id: string;
      project_id: string | null;
      confirmed_at: string | null;
      linked_user_id: string | null;
    }>({
      anonymousSignupId: id,
      token,
      columns: "id,project_id,confirmed_at,linked_user_id",
    });
    if (error === "Failed to validate anonymous access") return unavailable;
    if (error || !guest?.project_id || guest.id !== id) return invalid;
    const {
      data: rows,
      error: readError,
      count,
    } = await getAdminClient()
      .from("project_signups")
      .select("id,project_id,schedule_id", { count: "exact" })
      .eq("anonymous_id", id)
      .eq("status", "pending")
      .order("id")
      .limit(MAX_PENDING_SIGNUPS);
    if (
      readError ||
      !rows ||
      rows.length !== count ||
      rows.some((row) => row.project_id !== guest.project_id)
    )
      return unavailable;
    if (!rows.length)
      return guest.confirmed_at
        ? { state: "confirmed" }
        : {
            state: "error",
            message: "There are no pending shifts for this signup.",
          };
    if (guest.linked_user_id) return invalid;

    // Guest credentials authorize the signup. Read the event with the
    // visitor's normal visibility rules, just as on the receipt.
    const client = await createClient();
    const { data: project, error: projectError } = await client
      .from("projects")
      .select("id,title,schedule,event_type,project_timezone")
      .eq("id", guest.project_id)
      .maybeSingle<GuestProject>();
    if (projectError || project?.id !== guest.project_id) return unavailable;
    return {
      state: "pending",
      projectId: project.id,
      title: project.title,
      slots: rows.map((row) => ({
        id: row.id,
        scheduleId: row.schedule_id,
        label: guestShiftDetails(project, row.schedule_id).scheduleLabel,
      })),
    };
  } catch {
    return unavailable;
  }
}

export type ConfirmationResult = Exclude<Review, PendingReview>;

/** The page binds the exact server-rendered review to its form action. */
export async function confirmGuestReview(
  id: string,
  token: string,
  review: PendingReview,
): Promise<ConfirmationResult> {
  const current = await readGuestReview(id, token);
  if (current.state !== "pending") return current;
  if (
    current.projectId !== review.projectId ||
    current.title !== review.title ||
    current.slots.length !== review.slots.length ||
    current.slots.some(
      (slot, i) =>
        slot.id !== review.slots[i]?.id ||
        slot.scheduleId !== review.slots[i]?.scheduleId ||
        slot.label !== review.slots[i]?.label,
    )
  )
    return changed;
  try {
    const result = await confirmAnonymousSignupWithCapacity(id, {
      token,
      projectId: current.projectId,
      slots: Object.fromEntries(
        current.slots.map((slot) => [slot.id, slot.scheduleId]),
      ),
    });
    if (result.error instanceof AnonymousSignupWaiverError)
      return { state: "error", message: result.error.message };
    if (result.error || !result.data) return uncertain;
    switch (result.data.outcome) {
      case "invalid_link":
        return invalid;
      case "slot_full":
        return {
          state: "error",
          message:
            "A selected shift is full. No shifts were confirmed. Contact the organizer to find another time.",
        };
      case "project_closed":
        return {
          state: "error",
          message:
            "This project is no longer accepting signups. No shifts were confirmed.",
        };
      case "invalid_slot":
        return changed;
      case "already_confirmed":
      case "confirmed":
        break;
      default:
        return uncertain;
    }
  } catch {
    return uncertain;
  }
  try {
    revalidatePath(`/projects/${current.projectId}`);
    revalidatePath(`/projects/${current.projectId}/signups`);
    revalidatePath(`/anonymous/${id}`);
  } catch {
    // The transaction already committed. A retry will read the same result.
  }
  return { state: "confirmed" };
}
