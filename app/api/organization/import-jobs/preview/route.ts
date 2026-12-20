import {
  ENROLLMENT_PAUSED_MESSAGE,
  isOrganizationEnrollmentPaused,
} from "@/lib/organization/enrollment-admission";
import { hasActiveOrganizationAdminMembership } from "@/lib/organization/active-membership";
import {
  contactImportError,
  parseContactImportFile,
} from "@/lib/organization/contact-import-parser";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import type { ContactImportFilePreview } from "@/types/contact-import";

function reply(body: ContactImportFilePreview, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

// Keep preview on a separate read-only route. A previous version of the
// import endpoint would ignore a preview flag and immediately send mail.
export async function POST(request: Request) {
  const { user } = await getAuthUser();
  if (!user)
    return reply(
      { success: false, error: "Sign in to review this file." },
      401,
    );
  if (isOrganizationEnrollmentPaused())
    return reply({ success: false, error: ENROLLMENT_PAUSED_MESSAGE }, 503);

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const org = form?.get("organizationId");
  if (!(file instanceof File) || typeof org !== "string" || !org.trim())
    return reply(
      {
        success: false,
        error: "Choose a CSV or Excel file and an organization.",
      },
      400,
    );
  const client = await createClient();
  if (!(await hasActiveOrganizationAdminMembership(client, org, user.id)))
    return reply(
      {
        success: false,
        error: "Only active organization administrators can review an import.",
      },
      403,
    );
  try {
    const { rows, summary, invalidRows } = await parseContactImportFile(file);
    return reply({
      success: true,
      summary,
      sample: rows
        .slice(0, 10)
        .map(({ rowNumber, email }) => ({ rowNumber, email })),
      invalidRowNumbers: invalidRows.slice(0, 10).map((row) => row.rowNumber),
    });
  } catch (error) {
    return reply({ success: false, error: contactImportError(error) }, 400);
  }
}
