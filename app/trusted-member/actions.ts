"use server";
import { revalidatePath } from "next/cache";
import { safeConsole } from "@/lib/safe-console";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createClient } from "@/lib/supabase/server";
import {
  readTrustedAccess,
  type TrustedAccessState,
} from "@/lib/organization/trusted-access";
import { notifyAdminsBatched } from "@/services/admin-notifications";
import { applicationSchema, type TrustedApplication } from "./application";

type ApplicationResult =
  | { error: string; success?: never; existing?: never; state?: never }
  | {
      error?: never;
      success: true;
      existing: boolean;
      state: "pending" | "approved";
    };

const uncertain = {
  error:
    "We couldn’t confirm your application. Try again to check whether it was received.",
};

function receipt(state: TrustedAccessState, existing = true) {
  if (state === "new" || state === "unavailable") return uncertain;
  revalidatePath("/trusted-member");
  revalidatePath("/organization");
  revalidatePath("/organization/create");
  if (state === "declined")
    return {
      error:
        "Your previous application wasn’t approved. Contact support@lets-assist.com for help.",
    };
  return { success: true as const, existing, state };
}

export async function submitTrustedMember(
  input: TrustedApplication & { applicantId?: string },
): Promise<ApplicationResult> {
  const parsed = applicationSchema.safeParse(input);
  if (!parsed.success)
    return {
      error: parsed.error.issues[0]?.message || "Check the application fields.",
    };
  const supabase = await createClient();
  const user = await verifiedActionUser();
  if (!user)
    return { error: "Sign in before applying for Trusted Member access." };
  if (input.applicantId !== undefined && input.applicantId !== user.id)
    return {
      error:
        "Your account changed. Reload this page to review your details before applying.",
    };

  const access = await readTrustedAccess(supabase, user.id);
  if (access.state !== "new") return receipt(access.state);

  // The unique user_id is the final arbiter of simultaneous submissions.
  // Only the insert winner notifies reviewers. A retry never overwrites
  // existing answers or resets a decision that an administrator just made.
  const { error } = await supabase.from("trusted_member").insert({
    id: user.id,
    user_id: user.id,
    ...parsed.data,
    status: null,
  });
  if (error?.code === "23505") {
    const current = await readTrustedAccess(supabase, user.id);
    return receipt(current.state);
  }
  if (error) return uncertain;

  try {
    await notifyAdminsBatched({
      type: "trusted_member_application",
      applicationId: user.id,
      applicantName: parsed.data.name,
      applicantEmail: parsed.data.email,
    });
  } catch {
    safeConsole.error(
      "Trusted member application saved. The reviewer notification could not be confirmed.",
    );
  }
  revalidatePath("/admin/trusted-members");
  return receipt("pending", false);
}
