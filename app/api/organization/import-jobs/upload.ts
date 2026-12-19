import "server-only";
import { NextResponse } from "next/server";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createClient } from "@/lib/supabase/server";
import {
  ENROLLMENT_PAUSED_MESSAGE,
  isOrganizationEnrollmentPaused,
} from "@/lib/organization/enrollment-admission";
import { normalizeInvitationDuration } from "@/lib/organization/invitation-utils";
import {
  prepareContactImport,
  type ContactImportUpload,
} from "@/lib/organization/contact-import-review";

export function importResponse(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function readImportUpload(request: Request) {
  const user = await verifiedActionUser();
  if (!user)
    return importResponse(
      { success: false, error: "Sign in to import contacts." },
      401,
    );
  if (isOrganizationEnrollmentPaused())
    return importResponse(
      { success: false, error: ENROLLMENT_PAUSED_MESSAGE },
      503,
    );
  const form = await request.formData();
  const organizationId = String(form.get("organizationId") ?? "").trim();
  const role = String(form.get("role") ?? "member")
    .trim()
    .toLowerCase();
  const file = form.get("file");
  if (!organizationId)
    return importResponse(
      { success: false, error: "Choose an organization." },
      400,
    );
  if (role !== "member" && role !== "staff")
    return importResponse(
      { success: false, error: "Choose member or staff access." },
      400,
    );
  if (!(file instanceof File))
    return importResponse(
      { success: false, error: "Choose a CSV or Excel file." },
      400,
    );
  const upload: ContactImportUpload = {
    supabase: await createClient(),
    organizationId,
    userId: user.id,
    role,
    file,
    invitationDuration: normalizeInvitationDuration(
      form.get("invitationDuration"),
    ),
    ...(form.has("reviewKey") && { reviewKey: String(form.get("reviewKey")) }),
  };
  const result = await prepareContactImport(upload);
  if (!result.success)
    return importResponse(
      { success: false, error: result.error },
      result.status,
    );
  return { upload, prepared: result };
}
