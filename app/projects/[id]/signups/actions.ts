"use server";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { getAdminClient } from "@/lib/supabase/admin";
import { authorizedProject, maxRosterSize } from "../roster-project";
import { safeConsole } from "@/lib/safe-console";
import {
  readReportSourcePages,
  createReportSourceBudget,
  ReportSourceError,
  REPORT_SOURCE_PAGE_SIZE,
} from "@/lib/organization/report/source-pages";
import { buildSignaturePreviewSummary } from "@/lib/waiver/signature-preview";
import type { WaiverPreviewSignature } from "@/components/projects/WaiverPreviewDialog";
import type { OrganizerSignup, SignupProject } from "./signups-format";

type Result =
  | { signups: OrganizerSignup[]; project: SignupProject; error?: undefined }
  | { error: string; signups?: undefined; project?: undefined };
type RosterRow = Omit<
  OrganizerSignup,
  "waiver_signature" | "anonymous_signup"
> & {
  anonymous_signup?:
    | (NonNullable<OrganizerSignup["anonymous_signup"]> & {
        project_id: string;
      })
    | null;
  project_id: string;
  waiver_signature?: WaiverPreviewSignature | WaiverPreviewSignature[] | null;
};
function preview(signature: WaiverPreviewSignature): WaiverPreviewSignature {
  const {
    id,
    created_at,
    signature_type,
    signature_text,
    signed_at,
    signer_name,
    signature_payload,
  } = signature;
  return {
    id,
    created_at,
    signature_type,
    signature_text,
    signed_at,
    signer_name,
    signature_summary: buildSignaturePreviewSummary(signature_payload),
    signature_payload: null,
  };
}

function signupDetails(
  row: RosterRow,
  project: SignupProject,
): OrganizerSignup {
  if (row.project_id !== project.id) throw new ReportSourceError("changed");
  const { waiver_signature: signatures } = row;
  const signature = Array.isArray(signatures) ? signatures[0] : signatures;
  const guest = row.anonymous_signup;
  return {
    id: row.id,
    created_at: row.created_at,
    status: row.status,
    user_id: row.user_id,
    anonymous_id: row.anonymous_id,
    schedule_id: row.schedule_id,
    volunteer_comment: project.enable_volunteer_comments
      ? row.volunteer_comment
      : null,
    response_data: project.signup_form_schema ? row.response_data : null,
    profile: row.user_id ? row.profile : undefined,
    anonymous_signup:
      !row.user_id &&
      guest &&
      row.anonymous_id === guest.id &&
      guest.project_id === project.id
        ? {
            id: guest.id,
            name: guest.name,
            email: guest.email,
            phone_number: guest.phone_number,
            confirmed_at: guest.confirmed_at,
          }
        : undefined,
    waiver_signature:
      project.waiver_required && signature ? preview(signature) : undefined,
  };
}

/** Resolve access before using the privileged roster read. Do not present an
 * incomplete page as the full list or send raw signature data to the browser. */
export async function getOrganizerSignupsWithWaiverStatus(
  projectId: string,
): Promise<Result> {
  const denied = { error: "You don’t have access to this signup list." };
  try {
    const user = await verifiedActionUser();
    if (!user || !projectId) return denied;
    const admin = getAdminClient();
    const project = await authorizedProject(admin, projectId, user.id);
    if (!project) return denied;

    const columns =
      `
      id,project_id,created_at,status,user_id,anonymous_id,schedule_id,
      profile:profiles!project_signups_user_id_fkey_profiles(full_name,username,email,phone),
      anonymous_signup:anonymous_signups!project_signups_anonymous_id_fkey(id,project_id,name,email,phone_number,confirmed_at)
    ` +
      (project.enable_volunteer_comments ? ",volunteer_comment" : "") +
      (project.signup_form_schema ? ",response_data" : "") +
      (project.waiver_required
        ? ",waiver_signature:waiver_signatures!waiver_signatures_signup_project_fkey(id,created_at,signature_type,signature_text,signed_at,signer_name,signature_payload)"
        : "");
    const signups = await readReportSourcePages<OrganizerSignup>(
      async (after, limit) => {
        const query = admin
          .from("project_signups")
          .select(columns, after ? {} : { count: "exact" })
          .eq("project_id", project.id)
          .order("id", { ascending: true })
          .limit(limit);
        const { data, count, error } = await (after
          ? query.gt("id", after)
          : query);
        if (error || !data) throw new ReportSourceError("unavailable");
        return {
          data: (data as unknown as RosterRow[]).map((row) =>
            signupDetails(row, project),
          ),
          count,
          error: null,
        };
      },
      createReportSourceBudget(maxRosterSize),
    );

    // Long reads may span a role change. Discard the entire snapshot if the
    // actor lost management access, or the project moved between groups.
    if (signups.length >= REPORT_SOURCE_PAGE_SIZE) {
      const latest = await authorizedProject(admin, projectId, user.id);
      if (
        !latest ||
        latest.organization_id !== project.organization_id ||
        latest.creator_id !== project.creator_id ||
        latest.waiver_required !== project.waiver_required ||
        latest.enable_volunteer_comments !==
          project.enable_volunteer_comments ||
        JSON.stringify(latest.signup_form_schema) !==
          JSON.stringify(project.signup_form_schema)
      )
        return denied;
    }
    const {
      id,
      title,
      status,
      schedule,
      event_type,
      project_timezone,
      verification_method,
      waiver_required,
      enable_volunteer_comments,
      signup_form_schema,
      pause_signups,
    } = project;
    const details = {
      id,
      title,
      status,
      schedule,
      event_type,
      project_timezone,
      verification_method,
      waiver_required,
      enable_volunteer_comments,
      signup_form_schema,
      pause_signups,
    };
    return {
      project: details,
      signups: signups.sort(
        (a, b) =>
          b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id),
      ),
    };
  } catch (error) {
    const reason =
      error instanceof ReportSourceError ? error.reason : "unavailable";
    safeConsole.error("Could not load organizer signup list.", { reason });
    return {
      error:
        reason === "too_large"
          ? "This project has more than 10,000 signups. Contact support for a full roster."
          : reason === "changed"
            ? "The signup list changed while loading. Refresh to see the latest list."
            : "Couldn’t load volunteer signups. Try again.",
    };
  }
}
