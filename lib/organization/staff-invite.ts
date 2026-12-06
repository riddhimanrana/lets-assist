import { isOrganizationEnrollmentPaused } from "@/lib/organization/enrollment-admission";
import { safeConsole } from "@/lib/safe-console";
import { getAdminClient } from "@/lib/supabase/admin";
import { type StaffInviteOutcome } from "@/lib/organization/staff-invite-outcome";

export type { StaffInviteOutcome } from "@/lib/organization/staff-invite-outcome";

type AdminClient = ReturnType<typeof getAdminClient>;

interface ApplyStaffInviteParams {
  userId: string;
  staffToken: string;
  orgUsername: string;
}

interface ApplyStaffInviteOptions {
  adminClient?: AdminClient;
  now?: Date;
}

type StaffInviteRedemptionRow = {
  status: StaffInviteOutcome["status"];
  org_username: string;
  org_name: string | null;
};

export async function applyStaffInviteForUser(
  params: ApplyStaffInviteParams,
  options: ApplyStaffInviteOptions = {},
): Promise<StaffInviteOutcome> {
  const { userId, staffToken, orgUsername } = params;
  if (isOrganizationEnrollmentPaused())
    return { status: "paused", orgUsername };
  try {
    const adminClient = options.adminClient ?? getAdminClient();
    const now = options.now ?? new Date();
    const { data, error } = await adminClient.rpc("redeem_staff_join_token", {
      p_user_id: userId,
      p_staff_token: staffToken,
      p_org_username: orgUsername,
      p_redeemed_at: now.toISOString(),
    });
    if (error) {
      if (error.code === "55006") return { status: "paused", orgUsername };
      safeConsole.error("Error redeeming staff invite:", error);
      return { status: "error", orgUsername, retryable: true };
    }

    const row = (
      Array.isArray(data) ? data[0] : data
    ) as StaffInviteRedemptionRow | null;
    if (
      !row ||
      ![
        "success",
        "invalid_token",
        "expired_token",
        "org_not_found",
        "error",
      ].includes(row.status)
    ) {
      return { status: "error", orgUsername, retryable: true };
    }

    return {
      status: row.status,
      orgUsername: row.org_username || orgUsername,
      orgName: row.org_name,
    };
  } catch (error) {
    safeConsole.error("Error processing staff invite:", error);
    return { status: "error", orgUsername, retryable: true };
  }
}
