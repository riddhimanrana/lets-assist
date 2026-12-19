import { hasActiveOrganizationAdminMembership } from "@/lib/organization/active-membership";
import { createClient } from "@/lib/supabase/server";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import {
  createContactImportJobFromFile,
  CONTACT_IMPORT_COLUMNS,
  importContactsDirectFromFile,
} from "@/lib/organization/contact-import-jobs";
import { importResponse, readImportUpload } from "./upload";

export async function POST(request: Request) {
  try {
    const input = await readImportUpload(request);
    if (input instanceof Response) return input;
    const { upload, prepared } = input;
    const result =
      process.env.CONTACT_IMPORT_USE_JOBS === "true"
        ? await createContactImportJobFromFile(upload, prepared)
        : await importContactsDirectFromFile(upload, prepared);
    return importResponse(result, result.success ? 200 : 400);
  } catch {
    return importResponse(
      {
        success: false,
        error:
          "Couldn’t confirm the import. Check your invitations before trying again.",
      },
      500,
    );
  }
}

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const user = await verifiedActionUser();

    if (!user) {
      return importResponse({ success: false, error: "Unauthorized" }, 401);
    }

    const { searchParams } = new URL(request.url);
    const organizationId = searchParams.get("organizationId");

    if (!organizationId) {
      return importResponse(
        { success: false, error: "organizationId query param is required" },
        400,
      );
    }

    if (
      !(await hasActiveOrganizationAdminMembership(
        supabase,
        organizationId,
        user.id,
      ))
    ) {
      return importResponse(
        {
          success: false,
          error: "Only active organization admins can access import jobs.",
        },
        403,
      );
    }
    const { data: jobs, error } = await supabase
      .from("organization_contact_import_jobs")
      .select(CONTACT_IMPORT_COLUMNS)
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      return importResponse(
        { success: false, error: "Couldn’t load imports. Please try again." },
        400,
      );
    }

    return importResponse({ success: true, jobs: jobs || [] });
  } catch {
    return importResponse(
      { success: false, error: "Internal server error" },
      500,
    );
  }
}
