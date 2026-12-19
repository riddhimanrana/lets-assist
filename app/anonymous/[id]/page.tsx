import { guestShiftDetails } from "@/lib/projects/guest-shift";
import { isValidIanaTimezone } from "@/lib/projects/schedule-validation";
import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import {
  getProjectRetentionFinishedAt,
  type RetentionProject,
} from "@/lib/retention/project-finished-at";
import { zonedFormatter } from "@/lib/format/zoned-formatter";
import type { Project } from "@/types";
import {
  isVolunteerSessionPublished,
  matchVolunteerCertificate,
} from "@/lib/projects/volunteer-attendance-duration";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { notFound, redirect } from "next/navigation";
import AnonymousSignupClient from "./AnonymousSignupClient";
import type { ReceiptProject, SlotData } from "./_components/signup-schedule";
import {
  getAnonymousSignupAccessRecord,
  normalizeAnonymousSignupToken,
  type AnonymousSignupAccessRecord,
} from "@/lib/anonymous-signup-access";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
}

const dateLabel = zonedFormatter("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
});
type ReceiptSchedule = ReceiptProject &
  RetentionProject &
  Pick<Project, "published">;
type Waiver = { signed_at: string | null };
type Receipt = Omit<AnonymousSignupAccessRecord, "token"> & {
  slots: Array<
    Pick<
      SlotData,
      "status" | "schedule_id" | "check_in_time" | "check_out_time"
    > & {
      id: string;
      project_id: string;
      created_at: string | null;
      certificates: {
        id: string;
        type: string | null;
        project_id: string;
        schedule_id: string | null;
      }[];
      waiver: Waiver | Waiver[] | null;
    }
  >;
};

export default async function AnonymousSignupPage({
  params,
  searchParams,
}: PageProps): Promise<React.ReactElement> {
  const [{ id: signupId }, { token }] = await Promise.all([
    params,
    searchParams,
  ]);
  const accessToken = normalizeAnonymousSignupToken(token);
  if (!signupId || !accessToken) notFound();

  // Bind every slot and its metadata to the same token-checked snapshot.
  // No browser-supplied slot IDs, waiver evidence or download links. Actual
  // downloads and cancellations still recheck access at action time.
  const { data: guest, error } = await getAnonymousSignupAccessRecord<Receipt>({
    anonymousSignupId: signupId,
    token: accessToken,
    columns: `
      id,project_id,email,name,phone_number,confirmed_at,created_at,linked_user_id,
      slots:project_signups!project_signups_anonymous_id_fkey(
        id,project_id,created_at,status,schedule_id,check_in_time,check_out_time,
        certificates!certificates_signup_id_fkey(id,type,project_id,schedule_id),
        waiver:waiver_signatures!waiver_signatures_signup_project_fkey(signed_at)
      )`,
  });
  if (error || !guest || guest.id !== signupId) {
    safeConsole.error("Error fetching anonymous signup:", error);
    notFound();
  }
  if (!guest.slots.length) {
    if (guest.linked_user_id) redirect("/dashboard");
    notFound();
  }
  if (
    !guest.project_id ||
    guest.slots.some((slot) => slot.project_id !== guest.project_id)
  )
    notFound();

  // Project visibility remains subject to the visitor's RLS. Never forward
  // organizer settings, calendar identifiers or storage paths on a guest URL.
  const supabase = await createClient();
  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select(
      "id,title,status,event_type,schedule,published,project_timezone,waiver_required,verification_method,cancelled_at",
    )
    .eq("id", guest.project_id)
    .single<ReceiptSchedule>();

  if (projectError || !project) {
    safeConsole.error("Error fetching project:", projectError);
    notFound();
  }

  let hasLinkedAccount = Boolean(guest.linked_user_id);
  let linkedAccountVerified: boolean | null = false;
  let verificationEmail: string | null = null;
  if (guest.linked_user_id) {
    try {
      const { data, error: userError } =
        await getAdminClient().auth.admin.getUserById(guest.linked_user_id);
      if (userError?.code === "user_not_found" || (!userError && !data.user)) {
        hasLinkedAccount = false;
      } else if (userError) {
        throw userError;
      } else if (data.user) {
        linkedAccountVerified = Boolean(
          data.user.email_confirmed_at || data.user.phone_confirmed_at,
        );
        // A guest link must never disclose another account's address.
        if (
          !linkedAccountVerified &&
          data.user.email?.toLowerCase() === guest.email.toLowerCase()
        )
          verificationEmail = guest.email;
      }
    } catch {
      // The receipt and its cancellation rights come from the checked token.
      // An outage must not imply that the account needs new verification.
      safeConsole.error("Could not verify the linked account.");
      linkedAccountVerified = null;
    }
  }
  const timezone =
    project.project_timezone && isValidIanaTimezone(project.project_timezone)
      ? project.project_timezone
      : DEFAULT_PROJECT_TIMEZONE;
  const finishedAt = getProjectRetentionFinishedAt(project);
  const retentionDate = finishedAt
    ? dateLabel(timezone).format(finishedAt.getTime() + 30 * 86400000)
    : null;
  const slots: SlotData[] = guest.slots
    .sort(
      (a, b) =>
        (a.created_at ?? "").localeCompare(b.created_at ?? "") ||
        a.id.localeCompare(b.id),
    )
    .map((slot) => {
      const signature = Array.isArray(slot.waiver)
        ? slot.waiver[0]
        : slot.waiver;
      const published = isVolunteerSessionPublished(project, slot.schedule_id);
      const { scheduleLabel, endsAt } = guestShiftDetails(
        project,
        slot.schedule_id,
      );
      return {
        project_signup_id: slot.id,
        scheduleLabel,
        published,
        endsAt,
        status: slot.status,
        schedule_id: slot.schedule_id,
        check_in_time: slot.check_in_time,
        check_out_time: slot.check_out_time,
        waiverSignature:
          project.waiver_required && signature
            ? { signed_at: signature.signed_at }
            : null,
        certificateId: published
          ? slot.certificates.find((cert) =>
              matchVolunteerCertificate(project, slot, {
                ...cert,
                signup_id: slot.id,
              }),
            )?.id
          : undefined,
      };
    });

  return (
    <AnonymousSignupClient
      // Removed slots and link state must not carry over between guest IDs.
      key={signupId}
      id={signupId}
      renderedAt={Date.now()}
      accessToken={accessToken}
      name={guest.name}
      email={guest.email}
      phone_number={guest.phone_number}
      confirmed_at={guest.confirmed_at}
      created_at={guest.created_at}
      project={{
        id: project.id,
        title: project.title,
        project_timezone: timezone,
        waiver_required: project.waiver_required,
        verification_method: project.verification_method,
      }}
      retentionDate={retentionDate}
      isProjectCancelled={project.status === "cancelled"}
      slots={slots}
      hasLinkedAccount={hasLinkedAccount}
      verificationEmail={verificationEmail}
      linkedAccountVerified={linkedAccountVerified}
    />
  );
}
